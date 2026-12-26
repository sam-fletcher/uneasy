//go:build integration

package handler

// player_activity_integration_test.go — DB-driven coverage for the activity
// heartbeat (migration 055) and the presence/reminder summary GetGameState
// serves alongside the roster. The verdict logic itself is DB-free and lives
// in player_activity_test.go.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// activityHarness wires the real activity + state routes with one seeded
// session per player, so requests authenticate the way a browser's cookie
// does (same shape as newAssetHarness).
type activityHarness struct {
	t      *testing.T
	pool   *pgxpool.Pool
	q      *dbgen.Queries
	tg     testGame
	router http.Handler
	tokens []string
}

func newActivityHarness(t *testing.T, n int) *activityHarness {
	t.Helper()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, n)
	store := db.NewStore(pool)

	tokens := make([]string, n)
	for i, p := range tg.Players {
		tok, err := db.NewCookieToken()
		require.NoError(t, err)
		_, err = q.CreateSession(context.Background(), dbgen.CreateSessionParams{
			Token: tok, AccountID: p.AccountID,
		})
		require.NoError(t, err)
		tokens[i] = tok
	}

	r := mountedRouter(store, hub.NewManager())

	return &activityHarness{t: t, pool: pool, q: q, tg: tg, router: r, tokens: tokens}
}

func (h *activityHarness) do(method, path string, playerIdx int) *httptest.ResponseRecorder {
	h.t.Helper()
	req := httptest.NewRequest(method, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	return rec
}

// ping posts the heartbeat as players[idx], the way the table page does on
// mount and on tab-visible.
func (h *activityHarness) ping(playerIdx int) *httptest.ResponseRecorder {
	h.t.Helper()
	return h.do(http.MethodPost, tablePath(h.tg.Game.ID, "activity"), playerIdx)
}

// doBody is do() with a JSON request body, for the endpoints that take one.
func (h *activityHarness) doBody(method, path string, playerIdx int, body string) *httptest.ResponseRecorder {
	h.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	return rec
}

func tablePath(gameID int64, suffix string) string {
	return fmt.Sprintf("/api/tables/%d/%s", gameID, suffix)
}

// lastActiveOf reads the column directly — the point of these tests is what
// landed in the database, not what a query object reported about it.
func lastActiveOf(t *testing.T, pool *pgxpool.Pool, playerID int64) *time.Time {
	t.Helper()
	var ts *time.Time
	require.NoError(t, pool.QueryRow(context.Background(),
		`SELECT last_active_at FROM players WHERE id = $1`, playerID).Scan(&ts))
	return ts
}

// A fresh seat has never been recorded, the first ping records it, and a
// second ping inside the throttle window leaves the value alone — that last
// part is the whole reason the throttle lives in the UPDATE's WHERE clause.
func TestTouchActivity_RecordsThenThrottles(t *testing.T) {
	h := newActivityHarness(t, 2)
	player := h.tg.Players[0]

	require.Nil(t, lastActiveOf(t, h.pool, player.ID), "a seeded seat has no recorded visit")

	require.Equal(t, http.StatusNoContent, h.ping(0).Code)
	first := lastActiveOf(t, h.pool, player.ID)
	require.NotNil(t, first, "the first ping must record a visit")

	require.Equal(t, http.StatusNoContent, h.ping(0).Code)
	second := lastActiveOf(t, h.pool, player.ID)
	require.NotNil(t, second)
	assert.True(t, first.Equal(*second),
		"a second ping inside the throttle window must not rewrite the timestamp")
}

// Once the stored value is older than the throttle, the next ping refreshes
// it. Backdating simulates the client's hourly cadence without waiting an hour.
func TestTouchActivity_RefreshesOncePastTheThrottle(t *testing.T) {
	h := newActivityHarness(t, 2)
	player := h.tg.Players[0]

	require.Equal(t, http.StatusNoContent, h.ping(0).Code)
	stale := lastActiveOf(t, h.pool, player.ID)
	require.NotNil(t, stale)

	_, err := h.pool.Exec(context.Background(),
		`UPDATE players SET last_active_at = now() - interval '2 hours' WHERE id = $1`, player.ID)
	require.NoError(t, err)

	require.Equal(t, http.StatusNoContent, h.ping(0).Code)
	fresh := lastActiveOf(t, h.pool, player.ID)
	require.NotNil(t, fresh)
	assert.WithinDuration(t, time.Now(), *fresh, time.Minute,
		"a ping past the throttle must move the timestamp back to now")
}

// The endpoint is a table-membership boundary like every other /tables route:
// an account with no seat here must not be able to write to it.
func TestTouchActivity_RejectsNonMember(t *testing.T) {
	h := newActivityHarness(t, 2)

	// A second table in the SAME database — openTestDB truncates, so a second
	// harness would wipe the first game and hand the "outsider" a seat at the
	// only table left.
	other := newTestGame(t, h.q, 2)
	outsider := other.Players[0]
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = h.q.CreateSession(context.Background(), dbgen.CreateSessionParams{
		Token: tok, AccountID: outsider.AccountID,
	})
	require.NoError(t, err)

	req := httptest.NewRequest(http.MethodPost, tablePath(h.tg.Game.ID, "activity"), nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: tok})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.Nil(t, lastActiveOf(t, h.pool, outsider.ID),
		"a rejected ping must not record anything")
	assert.Nil(t, lastActiveOf(t, h.pool, h.tg.Players[0].ID),
		"and must not touch a seat at the target table either")
}

func (h *activityHarness) activityFromState(playerIdx int) map[int64]model.PlayerActivity {
	h.t.Helper()
	rec := h.do(http.MethodGet, tablePath(h.tg.Game.ID, "state"), playerIdx)
	require.Equal(h.t, http.StatusOK, rec.Code)

	var resp struct {
		PlayerActivity []model.PlayerActivity `json:"player_activity"`
	}
	require.NoError(h.t, json.Unmarshal(rec.Body.Bytes(), &resp))

	out := map[int64]model.PlayerActivity{}
	for _, a := range resp.PlayerActivity {
		out[a.PlayerID] = a
	}
	return out
}

// GetGameState carries the per-seat summary, and the reminder verdict reflects
// each account's real notification setup — two seats, two different verdicts,
// one response.
func TestGetGameState_ServesPlayerActivity(t *testing.T) {
	h := newActivityHarness(t, 2)
	viewer, other := h.tg.Players[0], h.tg.Players[1]

	require.Equal(t, http.StatusNoContent, h.ping(0).Code)

	setNotifications(t, h.pool, other.AccountID, false)

	byPlayer := h.activityFromState(0)
	require.Len(t, byPlayer, 2)

	mine := byPlayer[viewer.ID]
	require.NotNil(t, mine.LastActiveAt, "the seat that just pinged must carry a timestamp")
	assert.WithinDuration(t, time.Now(), *mine.LastActiveAt, time.Minute)
	// Seeded accounts have notifications on by default but never subscribe a
	// device — precisely the silent failure the no_device verdict exists for.
	assert.Equal(t, model.ReminderNoDevice, mine.Reminder)

	theirs := byPlayer[other.ID]
	assert.Nil(t, theirs.LastActiveAt, "a seat that never opened the table stays null")
	assert.Equal(t, model.ReminderOff, theirs.Reminder)
	assert.Nil(t, theirs.ReminderDueAt)
}

// With a real subscription and a pending timer, the summary reports the due
// time — the "reminder due in ~6h" case, and the one that proves the
// pending_notifications join reads the right column.
func TestGetGameState_ReportsScheduledReminder(t *testing.T) {
	h := newActivityHarness(t, 2)
	ctx := context.Background()
	waitee := h.tg.Players[0] // scene_setting focus player, per seedBase

	p256dh, auth := testSubscriptionKeys(t)
	_, err := h.q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
		AccountID: waitee.AccountID, Endpoint: "https://push.example/abc",
		P256dh: p256dh, Auth: auth,
	})
	require.NoError(t, err)
	require.NoError(t, reconcileWaitees(ctx, h.q, h.tg.Game.ID, time.Now()))

	got := h.activityFromState(0)[waitee.ID]
	assert.Equal(t, model.ReminderScheduled, got.Reminder)
	if assert.NotNil(t, got.ReminderDueAt, "a scheduled reminder must carry its due time") {
		// The first reminder is an hour after the tick that saw the wait, and a
		// seeded account has no zone, so there are no quiet hours to move it.
		assert.WithinDuration(t, time.Now().Add(time.Hour), *got.ReminderDueAt, time.Minute)
	}
}

// Once a reminder has gone the line says when, and once the last has, that no
// more will: the row and its due_at are still there, so reading them naively
// would count down to a ping that is not coming.
func TestGetGameState_ReportsRemindedThenExhausted(t *testing.T) {
	h := newActivityHarness(t, 2)
	ctx := context.Background()
	waitee := h.tg.Players[0] // scene_setting focus player, per seedBase

	p256dh, auth := testSubscriptionKeys(t)
	_, err := h.q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
		AccountID: waitee.AccountID, Endpoint: "https://push.example/abc",
		P256dh: p256dh, Auth: auth,
	})
	require.NoError(t, err)
	require.NoError(t, reconcileWaitees(ctx, h.q, h.tg.Game.ID, time.Now()))

	set := func(step int) {
		_, execErr := h.pool.Exec(ctx,
			`UPDATE pending_notifications
			 SET step = $2, last_sent_at = now() - interval '2 days', due_at = now() - interval '1 day'
			 WHERE player_id = $1`, waitee.ID, step)
		require.NoError(t, execErr)
	}

	set(1)
	// The next reminder is queued four hours out, as the ladder leaves it after
	// a send: the line shows it beside the last notification (owner, 2026-12-20).
	_, err = h.pool.Exec(ctx,
		`UPDATE pending_notifications SET due_at = now() + interval '4 hours' WHERE player_id = $1`, waitee.ID)
	require.NoError(t, err)
	got := h.activityFromState(1)[waitee.ID]
	assert.Equal(t, model.ReminderReminded, got.Reminder)
	require.NotNil(t, got.LastSentAt)
	assert.WithinDuration(t, time.Now().Add(-48*time.Hour), *got.LastSentAt, time.Minute)
	if assert.NotNil(t, got.ReminderDueAt, "a reminded wait with a reminder queued must name it") {
		assert.WithinDuration(t, time.Now().Add(4*time.Hour), *got.ReminderDueAt, time.Minute)
	}
	assert.False(t, got.ReminderMuted, "an unmuted reminded wait does not carry the mute into its line")

	// Muted, the next reminder goes when the mute ends, and the line still dates
	// the last notification. That outranks a wait past its last reminder.
	until := time.Now().Add(96 * time.Hour)
	muteSeat(t, h.q, waitee.ID, until)
	for _, step := range []int{1, reminderSteps} {
		set(step)
		got = h.activityFromState(1)[waitee.ID]
		assert.Equal(t, model.ReminderReminded, got.Reminder, "step %d", step)
		if assert.NotNil(t, got.ReminderDueAt, "step %d", step) {
			assert.WithinDuration(t, until, *got.ReminderDueAt, time.Minute)
		}
		assert.NotNil(t, got.LastSentAt)
		assert.True(t, got.ReminderMuted)
	}

	_, err = h.pool.Exec(ctx, `UPDATE players SET muted_until = NULL WHERE id = $1`, waitee.ID)
	require.NoError(t, err)
	set(reminderSteps)
	got = h.activityFromState(1)[waitee.ID]
	assert.Equal(t, model.ReminderExhausted, got.Reminder)
	require.NotNil(t, got.LastSentAt)
	assert.Nil(t, got.ReminderDueAt,
		"an exhausted wait must not serve its stale due time — there is nothing to count down to")
}

// accountZone reads the columns TouchActivity may write.
func accountZone(t *testing.T, pool *pgxpool.Pool, accountID int64) (zone *string, updated time.Time) {
	t.Helper()
	require.NoError(t, pool.QueryRow(context.Background(),
		`SELECT time_zone, updated_at FROM accounts WHERE id = $1`, accountID).Scan(&zone, &updated))
	return zone, updated
}

// The heartbeat carries the browser's zone for quiet hours. A tab left open on
// an older build sends no body, and nothing unreadable may cost the visit.
func TestTouchActivity_RecordsTheTimeZone(t *testing.T) {
	h := newActivityHarness(t, 2)
	player := h.tg.Players[0]
	path := tablePath(h.tg.Game.ID, "activity")
	post := func(body string) {
		t.Helper()
		require.Equal(t, http.StatusNoContent, h.doBody(http.MethodPost, path, 0, body).Code, "body %q", body)
	}

	require.Equal(t, http.StatusNoContent, h.ping(0).Code, "no body at all")
	zone, _ := accountZone(t, h.pool, player.AccountID)
	assert.Nil(t, zone)
	assert.NotNil(t, lastActiveOf(t, h.pool, player.ID), "the visit is recorded without a zone")

	post(`{"time_zone":"Asia/Kathmandu"}`)
	zone, first := accountZone(t, h.pool, player.AccountID)
	require.NotNil(t, zone)
	assert.Equal(t, "Asia/Kathmandu", *zone)

	post(`{"time_zone":"Asia/Kathmandu"}`)
	_, again := accountZone(t, h.pool, player.AccountID)
	assert.True(t, first.Equal(again), "the same zone is not written again")

	for _, body := range []string{`{"time_zone":"Mars/Olympus_Mons"}`, `{"time_zone":"Local"}`, `{"time_zone":""}`, `not json`, `{}`} {
		post(body)
		zone, _ = accountZone(t, h.pool, player.AccountID)
		require.NotNil(t, zone, "body %q", body)
		assert.Equal(t, "Asia/Kathmandu", *zone, "body %q must leave the zone alone", body)
	}

	post(`{"time_zone":"Europe/London"}`)
	zone, _ = accountZone(t, h.pool, player.AccountID)
	require.NotNil(t, zone)
	assert.Equal(t, "Europe/London", *zone, "a new zone replaces the old")
}

// The visit is what the call is for. A zone that can't be saved is sent again
// next time, so it mustn't turn a recorded visit into an error.
func TestTouchActivity_AFailedZoneWriteStillCounts(t *testing.T) {
	h := newActivityHarness(t, 2)
	player := h.tg.Players[0]
	exec := func(sql string) {
		_, err := h.pool.Exec(context.Background(), sql)
		require.NoError(t, err)
	}
	exec(`ALTER TABLE accounts ADD CONSTRAINT refuse_zones CHECK (time_zone IS NULL) NOT VALID`)
	t.Cleanup(func() { exec(`ALTER TABLE accounts DROP CONSTRAINT refuse_zones`) })

	rec := h.doBody(http.MethodPost, tablePath(h.tg.Game.ID, "activity"), 0, `{"time_zone":"Europe/London"}`)

	assert.Equal(t, http.StatusNoContent, rec.Code)
	assert.NotNil(t, lastActiveOf(t, h.pool, player.ID))
	zone, _ := accountZone(t, h.pool, player.AccountID)
	assert.Nil(t, zone, "the write really did fail")
}

// sendMute is a tap in the bell's sheet by seat, and what it was answered.
func (h *activityHarness) sendMute(t *testing.T, seat int, body string) (int, *time.Time) {
	t.Helper()
	rec := h.doBody(http.MethodPost, tablePath(h.tg.Game.ID, "reminder-mute"), seat, body)
	var got struct {
		MutedUntil *time.Time `json:"muted_until"`
	}
	if rec.Code == http.StatusOK {
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	}
	return rec.Code, got.MutedUntil
}

// Each length mutes for that many days from the tap; a second tap only moves the
// end; Unmute ends it and starts the wait's reminders again.
func TestSetReminderMute_LengthsAndUnmute(t *testing.T) {
	h := newActivityHarness(t, 2)
	ctx := context.Background()
	waitee := h.tg.Players[0] // scene_setting focus player, per seedBase
	require.NoError(t, reconcileWaitees(ctx, h.q, h.tg.Game.ID, time.Now().Add(-48*time.Hour)))
	_, err := h.pool.Exec(ctx, `UPDATE pending_notifications SET step = 3 WHERE player_id = $1`, waitee.ID)
	require.NoError(t, err)

	for _, days := range []int{3, 7, 21} {
		code, until := h.sendMute(t, 0, fmt.Sprintf(`{"days":%d}`, days))
		require.Equal(t, http.StatusOK, code)
		require.NotNil(t, until, "%d days", days)
		assert.WithinDuration(t, time.Now().Add(time.Duration(days)*24*time.Hour), *until, time.Minute)
		stored := mutedUntil(t, h.q, waitee.ID)
		require.NotNil(t, stored)
		assert.True(t, until.Equal(*stored))
	}
	row, err := h.q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 3, row.Step, "muting leaves the wait where it is")

	code, until := h.sendMute(t, 0, `{"unmute":true}`)
	require.Equal(t, http.StatusOK, code)
	assert.Nil(t, until)
	assert.Nil(t, mutedUntil(t, h.q, waitee.ID))
	row, err = h.q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 0, row.Step)
	assert.WithinDuration(t, time.Now().Add(time.Hour), row.DueAt.Time, time.Minute)

	code, until = h.sendMute(t, 0, `{"unmute":true}`)
	require.Equal(t, http.StatusOK, code, "unmuting twice is nothing")
	assert.Nil(t, until)
}

// A mute needs no wait: the table may have moved on between the row being drawn
// and the tap landing, or the check may not have seen the wait yet.
func TestSetReminderMute_NeedsNoPendingRow(t *testing.T) {
	h := newActivityHarness(t, 2)

	// players[1] is not the focus player, so reconcile never gave them a row.
	code, until := h.sendMute(t, 1, `{"days":7}`)

	require.Equal(t, http.StatusOK, code)
	assert.NotNil(t, until)
	assert.NotNil(t, mutedUntil(t, h.q, h.tg.Players[1].ID))
}

// Only the new shape is read: an older tab's {"muted": …} is neither an unmute
// nor a mute with no end.
func TestSetReminderMute_RejectsOtherShapes(t *testing.T) {
	h := newActivityHarness(t, 2)
	code, until := h.sendMute(t, 0, `{"days":3}`)
	require.Equal(t, http.StatusOK, code)

	for _, body := range []string{
		`{"muted":true}`, `{"muted":false}`, `{}`, ``, `not json`, `{"days":5}`, `{"days":0}`, `{"days":"3"}`,
		`{"unmute":false}`, `{"days":7,"unmute":true}`, `{"days":7,"muted":true}`,
	} {
		code, _ := h.sendMute(t, 0, body)
		assert.Equal(t, http.StatusBadRequest, code, "body %q", body)
		stored := mutedUntil(t, h.q, h.tg.Players[0].ID)
		require.NotNil(t, stored, "body %q", body)
		assert.True(t, until.Equal(*stored), "body %q changed the mute", body)
	}
}

func TestSetReminderMute_RejectsNonMember(t *testing.T) {
	h := newActivityHarness(t, 2)

	// A seat at a different table in the same database (openTestDB truncates,
	// so a second harness would wipe this one's game).
	other := newTestGame(t, h.q, 2)
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = h.q.CreateSession(context.Background(), dbgen.CreateSessionParams{
		Token: tok, AccountID: other.Players[0].AccountID,
	})
	require.NoError(t, err)

	req := httptest.NewRequest(
		http.MethodPost,
		tablePath(h.tg.Game.ID, "reminder-mute"),
		strings.NewReader(`{"days":3}`),
	)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: tok})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	assert.Equal(t, http.StatusForbidden, rec.Code)
}

// The table is told a seat is muted. When the mute ends reaches it only as the
// next reminder's time, and only for a wait the check has given a row: player
// rows go to everyone, so none may carry muted_until.
func TestSetReminderMute_TheOthersNeverGetTheDate(t *testing.T) {
	h := newActivityHarness(t, 2)
	ctx := context.Background()
	waitee := h.tg.Players[0] // scene_setting focus player, per seedBase
	p256dh, auth := testSubscriptionKeys(t)
	_, err := h.q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
		AccountID: waitee.AccountID, Endpoint: "https://push.example/abc",
		P256dh: p256dh, Auth: auth,
	})
	require.NoError(t, err)
	code, until := h.sendMute(t, 0, `{"days":21}`)
	require.Equal(t, http.StatusOK, code)

	for _, path := range []string{
		tablePath(h.tg.Game.ID, "state"),
		"/api/tables/" + itoa(h.tg.Game.ID),
		"/api/accounts/me/tables",
	} {
		rec := h.doBody(http.MethodGet, path, 1, "")
		require.Equal(t, http.StatusOK, rec.Code, path)
		assert.NotContains(t, rec.Body.String(), `muted_until":"`, path)
	}
	got := h.activityFromState(1)[waitee.ID]
	assert.Equal(t, model.ReminderMuted, got.Reminder)
	assert.Nil(t, got.ReminderDueAt, "no wait's row, so no time that would give the date away")

	require.NoError(t, reconcileWaitees(ctx, h.q, h.tg.Game.ID, time.Now()))
	got = h.activityFromState(1)[waitee.ID]
	if assert.NotNil(t, got.ReminderDueAt, "a wait with a row says when its next reminder goes") {
		// A seeded account has no zone, so there are no quiet hours to move it.
		assert.WithinDuration(t, *until, *got.ReminderDueAt, time.Second)
	}
}
