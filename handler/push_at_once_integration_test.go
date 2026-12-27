//go:build integration

// handler/push_at_once_integration_test.go — the two pushes a request sends at
// once: "Notifications are on" when a device is saved, and the test a player
// asks for (push_at_once.go). Every request goes through the mounted route table,
// as the deployed server serves it.

package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
)

// atOnce is one test's database, router and captured pushes.
type atOnce struct {
	t      *testing.T
	pool   *pgxpool.Pool
	q      *dbgen.Queries
	router http.Handler
	sent   *pushCapture
}

func newAtOnce(t *testing.T) *atOnce {
	t.Helper()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	return &atOnce{
		t: t, pool: pool, q: q, sent: capturePushes(t),
		router: mountedRouter(db.NewStore(pool), hub.NewManager()),
	}
}

// player is a signed-in account and its session cookie.
type player struct {
	id     int64
	cookie *http.Cookie
}

func (a *atOnce) player() player {
	a.t.Helper()
	acct, err := a.q.CreateAccount(context.Background(), dbgen.CreateAccountParams{
		Username: "at-once-" + randSuffix(), PasswordHash: "x",
	})
	require.NoError(a.t, err)
	return a.signedIn(acct.ID)
}

func (a *atOnce) signedIn(accountID int64) player {
	a.t.Helper()
	tok, err := db.NewCookieToken()
	require.NoError(a.t, err)
	_, err = a.q.CreateSession(context.Background(), dbgen.CreateSessionParams{Token: tok, AccountID: accountID})
	require.NoError(a.t, err)
	return player{id: accountID, cookie: &http.Cookie{Name: appMiddleware.SessionCookie, Value: tok}}
}

// send makes one request as p and returns the response. Safe from any goroutine.
func (a *atOnce) send(p player, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/api"+path, strings.NewReader(body))
	req.AddCookie(p.cookie)
	w := httptest.NewRecorder()
	a.router.ServeHTTP(w, req)
	return w
}

type atOnceAnswer struct {
	Result  string   `json:"result"`
	Test    *string  `json:"test"`
	Devices []string `json:"push_devices"`
}

func (a *atOnce) answer(w *httptest.ResponseRecorder, status int) atOnceAnswer {
	a.t.Helper()
	require.Equal(a.t, status, w.Code, w.Body.String())
	var out atOnceAnswer
	require.NoError(a.t, json.Unmarshal(w.Body.Bytes(), &out))
	return out
}

// saveBody is a save's JSON, with extra merged in.
func (a *atOnce) saveBody(endpoint string, extra map[string]any) string {
	a.t.Helper()
	p256dh, auth := testSubscriptionKeys(a.t)
	body := map[string]any{"endpoint": endpoint, "keys": map[string]string{"p256dh": p256dh, "auth": auth}}
	maps.Copy(body, extra)
	raw, err := json.Marshal(body)
	require.NoError(a.t, err)
	return string(raw)
}

// save posts a device as p, and waits for the push it sends.
func (a *atOnce) save(p player, endpoint string, extra map[string]any) atOnceAnswer {
	a.t.Helper()
	got := a.answer(a.send(p, http.MethodPost, "/push-subscriptions", a.saveBody(endpoint, extra)),
		http.StatusCreated)
	waitForPushes()
	return got
}

func testBody(endpoint, testID string) string {
	return fmt.Sprintf(`{"endpoint":%q,"test_id":%q}`, endpoint, testID)
}

func (a *atOnce) test(p player, endpoint, testID string) atOnceAnswer {
	a.t.Helper()
	return a.answer(a.send(p, http.MethodPost, "/push-subscriptions/test", testBody(endpoint, testID)),
		http.StatusOK)
}

// device saves a subscription without the route, so nothing is pushed.
func (a *atOnce) device(p player) string {
	a.t.Helper()
	endpoint := "https://push.test/at-once/" + randSuffix()
	subscribeDevice(a.t, a.q, p.id, endpoint)
	return endpoint
}

func (a *atOnce) count(sql string, args ...any) int {
	a.t.Helper()
	var n int
	require.NoError(a.t, a.pool.QueryRow(context.Background(), sql, args...).Scan(&n))
	return n
}

func (a *atOnce) counted(p player) int {
	a.t.Helper()
	return a.count(`SELECT count(*) FROM push_tests WHERE account_id = $1`, p.id)
}

func (a *atOnce) holds(p player, endpoint string) bool {
	a.t.Helper()
	return a.count(`SELECT count(*) FROM push_subscriptions WHERE account_id = $1 AND endpoint = $2`,
		p.id, endpoint) == 1
}

// savedAgo makes a device one saved that long ago.
func (a *atOnce) savedAgo(endpoint, ago string) {
	a.t.Helper()
	a.exec(`UPDATE push_subscriptions SET created_at = now() - $2::text::interval WHERE endpoint = $1`, endpoint, ago)
}

func (a *atOnce) exec(sql string, args ...any) {
	a.t.Helper()
	_, err := a.pool.Exec(context.Background(), sql, args...)
	require.NoError(a.t, err)
}

// answerSends makes every send from here on answer as given, still recording it.
func (a *atOnce) answerSends(gone bool, err error) {
	record := sendPushFunc
	sendPushFunc = func(ctx context.Context, endpoint, p256dh, auth string, payload []byte) (bool, error) {
		_, _ = record(ctx, endpoint, p256dh, auth, payload)
		return gone, err
	}
}

// trigger runs body before every row inserted into table that meets when.
func (a *atOnce) trigger(table, when, body string) {
	a.t.Helper()
	a.exec(`CREATE FUNCTION test_at_once() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ` +
		body + ` RETURN NEW; END $$`)
	a.t.Cleanup(func() { a.exec(`DROP FUNCTION test_at_once() CASCADE`) })
	a.exec(`CREATE TRIGGER test_at_once BEFORE INSERT ON ` + table +
		` FOR EACH ROW WHEN (` + when + `) EXECUTE FUNCTION test_at_once()`)
}

// quietZone is a zone where it is now the middle of the night.
func quietZone(t *testing.T) string {
	t.Helper()
	for offset := -12; offset <= 12; offset++ {
		name := fmt.Sprintf("Etc/GMT%+d", offset)
		if inQuietHours(time.Now(), zoneNamed(t, name)) {
			return name
		}
	}
	t.Fatal("no zone is in its quiet hours")
	return ""
}

// A turn-on and a test both go at once to a player who has muted everything, is
// in their quiet hours and used a table a moment ago, and neither touches the
// wait's reminders or the app-icon badge.
func TestPushAtOnce_HeldByNothingAndTouchesNoLadder(t *testing.T) {
	a := newAtOnce(t)
	tg := newTestGame(t, a.q, 2)
	waitee := tg.Players[0]
	p := a.signedIn(waitee.AccountID)
	require.NoError(t, reconcileWaitees(context.Background(), a.q, tg.Game.ID, time.Now()))
	a.exec(`UPDATE pending_notifications SET step = 2, last_sent_at = now() - interval '2 hours',
		due_at = now() - interval '1 minute' WHERE player_id = $1`, waitee.ID)
	a.exec(`UPDATE accounts SET muted_until = now() + interval '3 days', time_zone = $2 WHERE id = $1`,
		p.id, quietZone(t))
	a.exec(`UPDATE players SET muted_until = now() + interval '3 days', last_active_at = now() WHERE id = $1`,
		waitee.ID)
	before, err := a.q.GetPendingNotification(context.Background(), waitee.ID)
	require.NoError(t, err)

	other := a.device(p)
	endpoint := "https://push.test/held/" + randSuffix()
	a.save(p, endpoint, nil)
	assert.Equal(t, testResultSent, a.test(p, endpoint, "id-1").Result)

	got := a.sent.all()
	require.Len(t, got, 2)
	assert.Equal(t, []string{endpoint, endpoint}, []string{got[0].endpoint, got[1].endpoint},
		"the device in front of the player, never %s", other)
	assert.Equal(t, turnedOnPush(), got[0].payload)
	assert.Equal(t, testPush("id-1"), got[1].payload)

	after, err := a.q.GetPendingNotification(context.Background(), waitee.ID)
	require.NoError(t, err)
	assert.Equal(t, before, after, "no ladder, wait or last_sent_at is touched")
}

func TestPushTest_OnlyTheAccountsOwnDevice(t *testing.T) {
	a := newAtOnce(t)
	p, someone := a.player(), a.player()
	theirs := a.device(someone)

	assert.Equal(t, testResultNotYours, a.test(p, theirs, "id").Result)
	assert.Equal(t, testResultNotYours, a.test(p, "https://push.test/nowhere", "id").Result)
	assert.Empty(t, a.sent.all())
	assert.Zero(t, a.counted(p), "a wrong endpoint spends none of the five")

	// Turned off on this device, then a test asked for from a page that hasn't noticed.
	mine := a.device(p)
	require.Equal(t, http.StatusOK,
		a.send(p, http.MethodDelete, "/push-subscriptions", `{"endpoint":"`+mine+`"}`).Code)
	assert.Equal(t, testResultNotYours, a.test(p, mine, "id").Result)
	assert.Empty(t, a.sent.all())
}

func TestPushTest_FiveAnHourPerAccount(t *testing.T) {
	a := newAtOnce(t)
	p, someone := a.player(), a.player()
	endpoint, theirs := a.device(p), a.device(someone)

	for i := range pushTestLimit {
		require.Equal(t, testResultSent, a.test(p, endpoint, "id").Result, "test %d", i+1)
	}
	assert.Equal(t, testResultLimited, a.test(p, endpoint, "id").Result)
	assert.Len(t, a.sent.all(), pushTestLimit, "the sixth sends nothing")
	assert.Equal(t, pushTestLimit, a.counted(p), "and is not counted")
	assert.Equal(t, testResultSent, a.test(someone, theirs, "id").Result, "each account has its own five")

	a.exec(`UPDATE push_tests SET created_at = now() - interval '61 minutes' WHERE account_id = $1`, p.id)
	assert.Equal(t, testResultSent, a.test(p, endpoint, "id").Result, "an hour on, they are spent")
}

// Two tests asked for at once with one left can't both be the fifth. The insert
// is held open, so a count made without the account's lock would still read four.
func TestPushTest_TwoAtOnceAtTheLimit(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint := a.device(p)
	for range pushTestLimit - 1 {
		require.Equal(t, testResultSent, a.test(p, endpoint, "id").Result)
	}
	a.trigger("push_tests", "true", "PERFORM pg_sleep(0.3);")

	var wg sync.WaitGroup
	bodies := make([]string, 2)
	for i := range bodies {
		wg.Go(func() {
			bodies[i] = a.send(p, http.MethodPost, "/push-subscriptions/test", testBody(endpoint, "id")).Body.String()
		})
	}
	wg.Wait()

	assert.ElementsMatch(t, []string{`{"result":"sent"}` + "\n", `{"result":"limited"}` + "\n"}, bodies)
	assert.Equal(t, pushTestLimit, a.counted(p))
}

func TestPushTest_AGoneSubscriptionIsPrunedAndSaid(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint, kept := a.device(p), a.device(p)
	a.savedAgo(endpoint, "70 seconds")
	a.answerSends(true, nil)

	got := a.test(p, endpoint, "id")

	assert.Equal(t, testResultGone, got.Result)
	assert.False(t, a.holds(p, endpoint))
	assert.True(t, a.holds(p, kept))
	assert.Len(t, got.Devices, 1, "the answer says which devices are left")
	assert.Equal(t, 1, a.count(`SELECT count FROM notification_stats WHERE name = 'subscription_gone'`))
	assert.Equal(t, 1, a.counted(p))
}

// Google's push service can answer "gone" for a subscription it doesn't know yet,
// so a test asked for just after "Turn on" must not delete the new device.
func TestPushTest_ADeviceSavedInTheLastMinuteIsKept(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint := "https://push.test/new/" + randSuffix()
	a.save(p, endpoint, nil)
	a.answerSends(true, nil)

	a.savedAgo(endpoint, "50 seconds")
	assert.Equal(t, testResultFailed, a.test(p, endpoint, "id").Result)
	assert.True(t, a.holds(p, endpoint))

	// Saving it again starts its minute again.
	a.savedAgo(endpoint, "5 minutes")
	a.save(p, endpoint, nil)
	assert.Equal(t, testResultFailed, a.test(p, endpoint, "id").Result)
	assert.True(t, a.holds(p, endpoint))
}

func TestPushTest_AFailedSendIsNotCalledSent(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint := a.device(p)
	a.answerSends(false, errors.New("push service answered 500"))

	assert.Equal(t, testResultFailed, a.test(p, endpoint, "id").Result)
	assert.True(t, a.holds(p, endpoint), "only a gone subscription is deleted")
}

func TestPushAtOnce_AServerWithoutKeys(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint := a.device(p)
	SetVAPIDKeys("", "", "")

	assert.Equal(t, testResultUnavailable, a.test(p, endpoint, "id").Result)
	got := a.save(p, endpoint, map[string]any{"test_id": "id"})
	require.NotNil(t, got.Test)
	assert.Equal(t, testResultUnavailable, *got.Test)
	assert.True(t, a.holds(p, endpoint))
	assert.Empty(t, a.sent.all())
	assert.Zero(t, a.counted(p), "nothing sent, nothing counted")
}

func TestPushAtOnce_ABadRequestSavesAndSendsNothing(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	held, fresh := a.device(p), "https://push.test/bad/"+randSuffix()
	long := strings.Repeat("a", maxPushTestIDLen+1)

	for name, body := range map[string]string{
		"no id":         `{"endpoint":"` + held + `"}`,
		"empty id":      testBody(held, ""),
		"long id":       testBody(held, long),
		"id not text":   `{"endpoint":"` + held + `","test_id":7}`,
		"no endpoint":   `{"test_id":"id"}`,
		"not even JSON": `{`,
	} {
		w := a.send(p, http.MethodPost, "/push-subscriptions/test", body)
		assert.Equal(t, http.StatusBadRequest, w.Code, "test route, %s", name)
	}
	for name, extra := range map[string]map[string]any{
		"long id":               {"test_id": long},
		"id not text":           {"test_id": 7},
		"long old endpoint":     {"old_endpoint": "https://push.test/" + strings.Repeat("a", maxPushEndpointLen)},
		"old endpoint not text": {"old_endpoint": 7},
	} {
		body := a.saveBody(fresh, extra)
		w := a.send(p, http.MethodPost, "/push-subscriptions", body)
		assert.Equal(t, http.StatusBadRequest, w.Code, "save, %s", name)
	}
	waitForPushes()
	assert.False(t, a.holds(p, fresh))
	assert.Empty(t, a.sent.all())
	assert.Zero(t, a.counted(p))
}

// Every turn-on says so, a device the server already held included, and none of
// them counts towards the five.
func TestPushTurnedOn_EveryTurnOn(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint := "https://push.test/again/" + randSuffix()

	first := a.save(p, endpoint, nil)
	a.save(p, endpoint, nil)

	assert.Nil(t, first.Test, "a save with no test_id says nothing about one")
	got := a.sent.all()
	require.Len(t, got, 2)
	for _, push := range got {
		assert.Equal(t, sentPush{endpoint, turnedOnPush()}, push)
	}
	assert.Zero(t, a.counted(p))
}

func TestPushTurnedOn_AFailureNeverFailsTheSave(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	failing, gone := "https://push.test/fails/"+randSuffix(), "https://push.test/gone/"+randSuffix()

	a.answerSends(false, errors.New("unreachable"))
	a.save(p, failing, nil)
	assert.True(t, a.holds(p, failing))

	// Google says this of a subscription made an instant before, so it is not
	// believed here: the next reminder or test prunes one that really has gone.
	a.answerSends(true, nil)
	got := a.save(p, gone, map[string]any{"test_id": "id"})
	assert.Equal(t, testResultSending, *got.Test)
	assert.True(t, a.holds(p, gone), "a just-saved device is never pruned")
	a.save(p, gone, nil)
	assert.True(t, a.holds(p, gone))
	a.savedAgo(gone, "70 seconds")
	assert.Equal(t, testResultGone, a.test(p, gone, "later").Result)
	assert.False(t, a.holds(p, gone), "a test a player asks for does prune")
}

func TestPushTryAgain_SwapsTheDeviceAndSendsTheTest(t *testing.T) {
	a := newAtOnce(t)
	p, someone := a.player(), a.player()
	old, theirs := a.device(p), a.device(someone)
	fresh := "https://push.test/fresh/" + randSuffix()

	got := a.save(p, fresh, map[string]any{"old_endpoint": old, "test_id": "again"})

	require.NotNil(t, got.Test)
	assert.Equal(t, testResultSending, *got.Test)
	assert.Len(t, got.Devices, 1)
	assert.Equal(t, []sentPush{{fresh, testPush("again")}}, a.sent.all(), "one push, the test")
	assert.False(t, a.holds(p, old))
	assert.True(t, a.holds(p, fresh))
	assert.Equal(t, 1, a.counted(p))

	// Another account's endpoint as the old one is left alone.
	a.save(p, fresh, map[string]any{"old_endpoint": theirs})
	assert.True(t, a.holds(someone, theirs))

	// A browser that subscribes back to the same endpoint keeps it.
	a.save(p, fresh, map[string]any{"old_endpoint": fresh, "test_id": "same"})
	assert.True(t, a.holds(p, fresh))
}

func TestPushTryAgain_PastTheLimitSavesAndSendsNothing(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	old := a.device(p)
	for range pushTestLimit {
		require.Equal(t, testResultSent, a.test(p, old, "id").Result)
	}
	fresh := "https://push.test/sixth/" + randSuffix()

	got := a.save(p, fresh, map[string]any{"old_endpoint": old, "test_id": "sixth"})

	require.NotNil(t, got.Test)
	assert.Equal(t, testResultLimited, *got.Test)
	assert.True(t, a.holds(p, fresh))
	assert.False(t, a.holds(p, old))
	assert.Len(t, a.sent.all(), pushTestLimit, "not even \"Notifications are on\"")
}

// The save and the delete of the old device succeed or fail together, and a save
// that failed has spent none of the five.
func TestPushTryAgain_AFailedSaveKeepsTheOldDevice(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	old := a.device(p)
	fresh := "https://push.test/refused/" + randSuffix()
	a.trigger("push_subscriptions", "NEW.endpoint LIKE '%/refused/%'", "RAISE EXCEPTION 'refused';")

	w := a.send(p, http.MethodPost, "/push-subscriptions",
		a.saveBody(fresh, map[string]any{"old_endpoint": old, "test_id": "id"}))
	waitForPushes()

	assert.Equal(t, http.StatusInternalServerError, w.Code)
	assert.True(t, a.holds(p, old))
	assert.Empty(t, a.sent.all())
	assert.Zero(t, a.counted(p))
}

// A push service that takes its time holds up neither the save's answer nor
// another account's request, has a time limit of its own that the request's end
// doesn't cancel, and is waited for by a server shutting down.
func TestPushTurnedOn_ASlowPushServiceHoldsNothingUp(t *testing.T) {
	a := newAtOnce(t)
	p, someone := a.player(), a.player()
	release := make(chan struct{})
	sends := make(chan context.Context, 2)
	sendPushFunc = func(ctx context.Context, _, _, _ string, _ []byte) (bool, error) {
		sends <- ctx
		<-release
		return false, nil
	}
	// The deployed server's request timeout, whose context ends with the request.
	router := chi.NewRouter()
	Mount(router, RouteConfig{Store: db.NewStore(a.pool), Manager: hub.NewManager(), RequestTimeout: 30 * time.Second})
	srv := httptest.NewServer(router)
	// Cleanups run last first: the sends are released before the server, which
	// waits for its requests, and before capturePushes, which waits for the sends.
	t.Cleanup(srv.Close)
	var once sync.Once
	free := func() { once.Do(func() { close(release) }) }
	t.Cleanup(free)
	client := &http.Client{Timeout: 5 * time.Second}
	for _, who := range []player{p, someone} {
		req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/push-subscriptions",
			strings.NewReader(a.saveBody("https://push.test/slow/"+randSuffix(), nil)))
		require.NoError(t, err)
		req.AddCookie(who.cookie)
		res, err := client.Do(req)
		require.NoError(t, err, "the answer doesn't wait for the push")
		require.NoError(t, res.Body.Close())
		assert.Equal(t, http.StatusCreated, res.StatusCode)

		var sendCtx context.Context
		select {
		case sendCtx = <-sends:
		case <-time.After(5 * time.Second):
			t.Fatal("no push was sent")
		}
		require.NoError(t, sendCtx.Err(), "the request has ended; the send has not")
		deadline, ok := sendCtx.Deadline()
		require.True(t, ok, "the send has a time limit")
		assert.LessOrEqual(t, time.Until(deadline), savedPushTimeout)
	}

	short, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	left := WaitForPushes(short)
	require.Error(t, short.Err(), "with a send out, the wait lasts to its deadline")

	free()
	long, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	WaitForPushes(long)
	require.NoError(t, long.Err(), "and ends once the sends are in")
	<-left
}

// The push waits before it goes. A device turned off in that wait gets none, and
// one saved again in it gets one push, under the new keys.
func TestPushTurnedOn_WaitsThenReadsTheDeviceAgain(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	kept, off := "https://push.test/kept/"+randSuffix(), "https://push.test/off/"+randSuffix()

	// Every send is held in its wait until release; capturePushes puts both back.
	release := make(chan struct{})
	var once sync.Once
	free := func() { once.Do(func() { close(release) }) }
	t.Cleanup(free)
	waits := make(chan time.Duration, 3)
	savedPushWait = func(d time.Duration) {
		waits <- d
		<-release
	}
	keys := make(chan string, 3)
	record := sendPushFunc
	sendPushFunc = func(ctx context.Context, endpoint, p256dh, auth string, payload []byte) (bool, error) {
		keys <- p256dh
		return record(ctx, endpoint, p256dh, auth, payload)
	}

	for _, endpoint := range []string{kept, off} {
		require.Equal(t, http.StatusCreated,
			a.send(p, http.MethodPost, "/push-subscriptions", a.saveBody(endpoint, nil)).Code)
	}
	again := a.saveBody(kept, nil)
	require.Equal(t, http.StatusCreated, a.send(p, http.MethodPost, "/push-subscriptions", again).Code)
	require.Equal(t, http.StatusOK,
		a.send(p, http.MethodDelete, "/push-subscriptions", `{"endpoint":"`+off+`"}`).Code)
	for range 3 {
		select {
		case d := <-waits:
			assert.Equal(t, savedPushWaits[0], d)
		case <-time.After(5 * time.Second):
			t.Fatal("a send didn't wait")
		}
	}
	assert.Empty(t, a.sent.all(), "nothing goes before the wait is over")

	free()
	waitForPushes()

	assert.Equal(t, []sentPush{{kept, turnedOnPush()}}, a.sent.all(), "two saves close together send once")
	var body struct {
		Keys struct {
			P256dh string `json:"p256dh"`
		} `json:"keys"`
	}
	require.NoError(t, json.Unmarshal([]byte(again), &body))
	assert.Equal(t, body.Keys.P256dh, <-keys)
}

// goneFirst makes the first n sends from here on report their device gone and the
// rest succeed, recording them all.
func (a *atOnce) goneFirst(n int32) {
	record := sendPushFunc
	var sends atomic.Int32
	sendPushFunc = func(ctx context.Context, endpoint, p256dh, auth string, payload []byte) (bool, error) {
		_, _ = record(ctx, endpoint, p256dh, auth, payload)
		return sends.Add(1) <= n, nil
	}
}

// onWait runs before as the nth wait of the saves' pushes begins, counting from 1
// across all of them, and returns the waits so far. capturePushes puts it back.
func (a *atOnce) onWait(before func(n int)) func() []time.Duration {
	var mu sync.Mutex
	var waits []time.Duration
	savedPushWait = func(d time.Duration) {
		mu.Lock()
		waits = append(waits, d)
		n := len(waits)
		mu.Unlock()
		before(n)
	}
	return func() []time.Duration {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(waits)
	}
}

// A push service that doesn't know a new subscription yet is asked again, three
// times in all, and the device is kept whatever it says.
func TestPushTurnedOn_AGoneAnswerIsSentAgain(t *testing.T) {
	for name, tc := range map[string]struct {
		gone  int32
		sends int
	}{
		"taken at the second send":   {gone: 1, sends: 2},
		"taken at the third":         {gone: 2, sends: 3},
		"gone three times, given up": {gone: 99, sends: 3},
	} {
		t.Run(name, func(t *testing.T) {
			a := newAtOnce(t)
			p := a.player()
			endpoint := "https://push.test/later/" + randSuffix()
			a.goneFirst(tc.gone)
			waits := a.onWait(func(int) {})

			a.save(p, endpoint, map[string]any{"test_id": "id"})

			want := sentPush{endpoint, testPush("id")}
			assert.Equal(t, slices.Repeat([]sentPush{want}, tc.sends), a.sent.all())
			assert.Equal(t, savedPushWaits[:tc.sends], waits())
			assert.True(t, a.holds(p, endpoint))
			assert.Zero(t, a.count(`SELECT count(*) FROM notification_stats WHERE name = 'subscription_gone'`))
		})
	}
}

// Only "gone" is sent again: any other failure may have been delivered.
func TestPushTurnedOn_AnotherFailureIsNotSentAgain(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	a.answerSends(false, errors.New("push service answered 500"))
	waits := a.onWait(func(int) {})

	a.save(p, "https://push.test/500/"+randSuffix(), nil)

	assert.Len(t, a.sent.all(), 1)
	assert.Len(t, waits(), 1)
}

func TestPushTurnedOn_TurnedOffBetweenSendsStops(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint := "https://push.test/between/" + randSuffix()
	a.goneFirst(99)
	a.onWait(func(n int) {
		if n == 2 {
			body := `{"endpoint":"` + endpoint + `"}`
			assert.Equal(t, http.StatusOK, a.send(p, http.MethodDelete, "/push-subscriptions", body).Code)
		}
	})

	a.save(p, endpoint, nil)

	assert.Len(t, a.sent.all(), 1)
}

// A save of the same device while the first is between sends takes over: its push
// goes, and the first save's goes no more.
func TestPushTurnedOn_SavedAgainBetweenSendsDoesNotDouble(t *testing.T) {
	a := newAtOnce(t)
	p := a.player()
	endpoint := "https://push.test/twice/" + randSuffix()
	again := a.saveBody(endpoint, nil)
	a.goneFirst(1)
	a.onWait(func(n int) {
		if n == 2 {
			assert.Equal(t, http.StatusCreated, a.send(p, http.MethodPost, "/push-subscriptions", again).Code)
		}
	})

	a.save(p, endpoint, map[string]any{"test_id": "first"})

	assert.Equal(t, []sentPush{{endpoint, testPush("first")}, {endpoint, turnedOnPush()}}, a.sent.all())
}

// A save that locks both the account's row and a device's takes the account's
// first: "Try again", which deletes the old device, and a plain save that turns a
// switched-off account on. With two orders, two at once deadlock. The test holds
// the account as a "Try again" does, and then deletes the device as it does.
func TestPushSave_LocksTheAccountBeforeTheDevice(t *testing.T) {
	for name, save := range map[string]func(held string) (endpoint string, extra map[string]any){
		"a plain save of the device": func(held string) (string, map[string]any) { return held, nil },
		"a save that deletes it": func(held string) (string, map[string]any) {
			return "https://push.test/swap/" + randSuffix(), map[string]any{"old_endpoint": held}
		},
	} {
		t.Run(name, func(t *testing.T) {
			a := newAtOnce(t)
			p := a.player()
			old := a.device(p)
			setNotifications(t, a.pool, p.id, false)
			ctx := context.Background()

			tx, err := a.pool.Begin(ctx)
			require.NoError(t, err)
			defer func() { _ = tx.Rollback(ctx) }()
			held := a.q.WithTx(tx)
			_, err = held.LockAccountForPush(ctx, p.id)
			require.NoError(t, err)

			endpoint, extra := save(old)
			body := a.saveBody(endpoint, extra)
			saved := make(chan int, 1)
			go func() { saved <- a.send(p, http.MethodPost, "/push-subscriptions", body).Code }()
			require.Eventually(t, func() bool {
				return a.count(`SELECT count(*) FROM pg_stat_activity
					WHERE datname = current_database() AND wait_event_type = 'Lock'`) > 0
			}, 5*time.Second, 10*time.Millisecond, "the save is waiting for the account")

			require.NoError(t, held.DeletePushSubscriptionByEndpoint(ctx, dbgen.DeletePushSubscriptionByEndpointParams{
				Endpoint: old, AccountID: p.id,
			}))
			require.NoError(t, tx.Commit(ctx))

			assert.Equal(t, http.StatusCreated, <-saved)
			assert.True(t, a.holds(p, endpoint))
			waitForPushes()
		})
	}
}
