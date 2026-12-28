package handler

// push_notifications_test.go — DB-free coverage for the pure pieces of the
// notification tick: payload encoding and the raw send/prune HTTP mechanics
// (mirrors notify_test.go's split between formatDiscordMessage and
// NotifyDiscord). When reminders go is in reminder_ladder_test.go; waitee
// reconciliation and the full send flow need a database and live in
// push_notifications_integration_test.go.

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// testSubscriptionKeys returns a structurally valid (but not tied to any
// real device) P-256 public key and auth secret — enough for webpush-go's
// ECDH step to succeed so sendPush actually reaches the relay.
func testSubscriptionKeys(t *testing.T) (p256dh, auth string) {
	t.Helper()
	_, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	return pub, "8Q1Ssq2t9BdMh0R4Y2iSEA"
}

func TestSendPush_SendsToConfiguredEndpoint(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	var gotContentEncoding string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotContentEncoding = r.Header.Get("Content-Encoding")
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	payload := []byte(`{"title":"Uneasy — your move"}`)

	prune, err := sendPush(context.Background(), srv.URL, p256dh, auth, payload)
	require.NoError(t, err)
	assert.False(t, prune)
	assert.Equal(t, "aes128gcm", gotContentEncoding)
}

func TestSendPush_PrunesOn410Gone(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusGone)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	payload := []byte(`{"title":"Uneasy — your move"}`)

	prune, err := sendPush(context.Background(), srv.URL, p256dh, auth, payload)
	require.NoError(t, err)
	assert.True(t, prune)
}

func TestSendPush_PrunesOn404NotFound(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	payload := []byte(`{"title":"Uneasy — your move"}`)

	prune, err := sendPush(context.Background(), srv.URL, p256dh, auth, payload)
	require.NoError(t, err)
	assert.True(t, prune)
}

// Every push asks for high urgency, which is what keeps the push service from
// holding one while a phone sleeps. A reminder and a test push both go through
// pushOne, so both are sent here; the header does not depend on the payload.
func TestPushOne_AsksForHighUrgency(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	got := make(chan string, 2)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.Header.Get("Urgency")
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	sub := dueSub{id: 1, endpoint: srv.URL + "/send/abc", p256dh: p256dh, auth: auth}
	reminder := []byte(`{"title":"Uneasy — your move"}`)
	testPush := []byte(`{"title":"Uneasy — a test"}`)

	for _, payload := range [][]byte{reminder, testPush} {
		require.Equal(t, pushSent, pushOne(context.Background(), nil, slog.New(slog.DiscardHandler), sub, payload))
	}
	assert.Equal(t, "high", <-got, "reminder")
	assert.Equal(t, "high", <-got, "test push")
}

// An accepted push is logged with the push service's host and the send's time,
// never the endpoint's path (a secret address) or the subscription's keys.
func TestPushOne_LogsAnAcceptedPushWithoutTheEndpointsSecret(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	sub := dueSub{id: 42, endpoint: srv.URL + "/wp/SECRET-PATH-TOKEN", p256dh: p256dh, auth: auth}

	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	assert.Equal(t, pushSent, pushOne(context.Background(), nil, logger, sub, []byte(`{"title":"Uneasy"}`)))

	out := logs.String()
	assert.Contains(t, out, "push notify: accepted")
	assert.Contains(t, out, "subscription_id=42")
	assert.Contains(t, out, "push_host=127.0.0.1")
	assert.Contains(t, out, "duration_ms=")
	assert.NotContains(t, out, "SECRET-PATH-TOKEN", "the endpoint's path is a secret")
	assert.NotContains(t, out, srv.Listener.Addr().String(), "the port is part of the endpoint's address")
	assert.NotContains(t, out, p256dh, "the subscription's keys are never logged")
	assert.NotContains(t, out, auth, "the subscription's keys are never logged")
}

// A refused push is logged as a failure and never as accepted.
func TestPushOne_ARefusedPushIsNotLoggedAsAccepted(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	sub := dueSub{id: 7, endpoint: srv.URL + "/send/abc", p256dh: p256dh, auth: auth}

	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	assert.Equal(t, pushFailed, pushOne(context.Background(), nil, logger, sub, []byte(`{"title":"Uneasy"}`)))

	out := logs.String()
	assert.Contains(t, out, "push notify: send failed")
	assert.Contains(t, out, "push service answered 500 Internal Server Error")
	assert.NotContains(t, out, "push notify: accepted")
}

// A send that fails before any answer (here a refused connection to a closed
// server) logs its cause and never the endpoint: the request's address, secret
// path and port are in the error text the HTTP client wraps around the cause.
func TestPushOne_AFailedSendLogsItsCauseNotTheEndpoint(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	sub := dueSub{id: 9, endpoint: srv.URL + "/wp/SECRET-PATH-TOKEN", p256dh: p256dh, auth: auth}

	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	assert.Equal(t, pushFailed, pushOne(context.Background(), nil, logger, sub, []byte(`{"title":"Uneasy"}`)))

	out := logs.String()
	assert.Contains(t, out, "push notify: send failed")
	assert.Contains(t, out, "connection refused", "the cause stays")
	assert.NotContains(t, out, "SECRET-PATH-TOKEN", "the endpoint's path is a secret")
	assert.NotContains(t, out, srv.Listener.Addr().String(), "the port is part of the endpoint's address")
	assert.NotContains(t, out, "push notify: accepted")
}

// A failed send still answers errors.Is for its cause, and its error names no endpoint.
func TestSendPush_AFailedSendKeepsItsCause(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = sendPush(ctx, srv.URL+"/send/SECRET-PATH-TOKEN", p256dh, auth, []byte(`{}`))
	require.Error(t, err)
	require.ErrorIs(t, err, context.Canceled)
	assert.NotContains(t, err.Error(), "SECRET-PATH-TOKEN")
}

// A save's push goes 3, 8 and 13 seconds after it, which leaves a test time to
// arrive inside the page's 20. The limit on the run must not cut off the last
// send, even when the push service takes all of pushPostTimeout over each, and
// must end inside the minute in which the device is never pruned.
func TestSavedPush_Times(t *testing.T) {
	var after []time.Duration
	var total time.Duration
	for _, d := range savedPushWaits {
		total += d
		after = append(after, total)
	}
	assert.Equal(t, []time.Duration{3 * time.Second, 8 * time.Second, 13 * time.Second}, after)
	assert.Greater(t, savedPushTimeout, total+time.Duration(len(savedPushWaits))*pushPostTimeout)
	assert.Less(t, savedPushTimeout, time.Minute)
}

// Rows come one per (wait, subscription): an account with two waits and two
// devices is one entry with two of each, and one with no device still gets its
// waits, so that they can be moved up the ladder or cleared.
func TestGroupByAccount(t *testing.T) {
	sub1, sub2 := int64(1), int64(2)
	endpoint1, endpoint2 := "https://a", "https://b"
	p256dh, auth := "p", "a"
	london := "Europe/London"

	row := func(account, player int64, sub *int64, endpoint *string) dbgen.ListNotificationWaitsRow {
		r := dbgen.ListNotificationWaitsRow{
			AccountID: account, PlayerID: player, GameID: player, NotificationsOn: true, TimeZone: &london,
			SubscriptionID: sub, Endpoint: endpoint,
		}
		if sub != nil {
			r.P256dh, r.Auth = &p256dh, &auth
		}
		return r
	}
	got := groupByAccount([]dbgen.ListNotificationWaitsRow{
		row(5, 10, &sub1, &endpoint1), row(5, 10, &sub2, &endpoint2),
		row(5, 11, &sub1, &endpoint1), row(5, 11, &sub2, &endpoint2),
		row(6, 20, nil, nil),
	}, time.Date(2027, 12, 14, 20, 15, 0, 0, time.UTC))

	require.Len(t, got, 2)
	assert.Equal(t, int64(5), got[0].accountID)
	require.Len(t, got[0].waits, 2)
	require.Len(t, got[0].subs, 2)
	assert.Equal(t, endpoint1, got[0].subs[0].endpoint)
	assert.Equal(t, endpoint2, got[0].subs[1].endpoint)
	require.NotNil(t, got[0].zone)
	assert.Equal(t, london, got[0].zone.String())
	require.Len(t, got[1].waits, 1)
	assert.Empty(t, got[1].subs)
}

// Which waits a push reminds: those due, and any falling due within three hours
// if something is going anyway. A first reminder is pulled forward only by a ping
// of its own seat, and a wait that has had its last is never due.
func TestRemindable(t *testing.T) {
	slot := time.Date(2027, 12, 14, 20, 15, 0, 0, time.UTC)
	wait := func(player int64, step int16, dueIn time.Duration) dbgen.ListNotificationWaitsRow {
		return dbgen.ListNotificationWaitsRow{PlayerID: player, Step: step, DueAt: slotTime(slot.Add(dueIn))}
	}
	players := func(waits []dbgen.ListNotificationWaitsRow) []int64 {
		var ids []int64
		for _, w := range waits {
			ids = append(ids, w.PlayerID)
		}
		return ids
	}
	account := func(subs int, waits ...dbgen.ListNotificationWaitsRow) *accountWaits {
		return &accountWaits{waits: waits, subs: make([]dueSub, subs)}
	}
	others := []dbgen.ListNotificationWaitsRow{
		wait(2, 2, 3*time.Hour),             // on the edge: rides
		wait(3, 2, 3*time.Hour+time.Minute), // past it
		wait(4, 0, 30*time.Minute),          // a first reminder
		wait(5, 5, -time.Hour),              // had its last
	}
	withDue := append([]dbgen.ListNotificationWaitsRow{wait(1, 0, 0)}, others...)

	elsewhere := map[int64]bool{9: true} // a ping at a table with no wait here
	assert.Equal(t, []int64{1, 2}, players(account(1, withDue...).remindable(slot, nil, nil)))
	assert.Equal(t, []int64{2}, players(account(1, others...).remindable(slot, elsewhere, nil)),
		"a ping is a push to ride, but brings no other table's first reminder")
	assert.Equal(t, []int64{2, 4}, players(account(1, others...).remindable(slot, map[int64]bool{4: true}, nil)),
		"a ping brings its own seat's first reminder")
	assert.Empty(t, account(1, others...).remindable(slot, nil, nil), "nothing is going, so nothing rides")
	assert.Equal(t, []int64{1}, players(account(0, withDue...).remindable(slot, nil, nil)), "no device, no push")
	assert.Empty(t, account(1, withDue...).remindable(slot, nil, map[int64]bool{1: true}),
		"a skipped wait is no push to ride")
}

// A refused message must not read as sent: a test notification says so to the
// player. 404 and 410 are the pruning cases, covered above.
func TestSendPush_AnythingButSuccessIsAFailure(t *testing.T) {
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")
	p256dh, auth := testSubscriptionKeys(t)

	for status, sent := range map[int]bool{
		http.StatusOK: true, http.StatusCreated: true, http.StatusAccepted: true,
		http.StatusBadRequest: false, http.StatusForbidden: false, http.StatusRequestEntityTooLarge: false,
		http.StatusTooManyRequests: false, http.StatusInternalServerError: false,
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(status)
		}))
		prune, err := sendPush(context.Background(), srv.URL, p256dh, auth, []byte(`{}`))
		srv.Close()
		assert.False(t, prune, "status %d", status)
		assert.Equal(t, sent, err == nil, "status %d: %v", status, err)
	}
}

// A redirect is followed only if the message goes with it, and only to https: a
// saved address must be https, and after a 301, 302 or 303 the next request is an
// empty GET, whose 2xx would read as sent.
func TestSendPush_FollowsARedirectOnlyWithTheMessageToHTTPS(t *testing.T) {
	p256dh, auth := pushKeys(t)

	for name, tc := range map[string]struct {
		start    func(http.Handler) *httptest.Server
		code     int
		followed bool
	}{
		"307 to plain http": {httptest.NewServer, http.StatusTemporaryRedirect, false},
		"307 to https":      {httptest.NewTLSServer, http.StatusTemporaryRedirect, true},
		"308 to https":      {httptest.NewTLSServer, http.StatusPermanentRedirect, true},
		"301 to https":      {httptest.NewTLSServer, http.StatusMovedPermanently, false},
		"302 to https":      {httptest.NewTLSServer, http.StatusFound, false},
		"303 to https":      {httptest.NewTLSServer, http.StatusSeeOther, false},
	} {
		t.Run(name, func(t *testing.T) {
			var reached atomic.Int32
			target := tc.start(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				reached.Add(1)
				body, err := io.ReadAll(r.Body)
				assert.NoError(t, err)
				assert.Equal(t, http.MethodPost, r.Method)
				assert.NotEmpty(t, body)
				w.WriteHeader(http.StatusCreated)
			}))
			defer target.Close()
			front := httptest.NewTLSServer(http.RedirectHandler(target.URL, tc.code))
			defer front.Close()
			trustTestTLS(t, front)

			prune, err := sendPush(context.Background(), front.URL, p256dh, auth, []byte(`{}`))

			assert.False(t, prune)
			if tc.followed {
				require.NoError(t, err)
				assert.EqualValues(t, 1, reached.Load())
				return
			}
			require.ErrorContains(t, err, strconv.Itoa(tc.code))
			assert.Zero(t, reached.Load(), "the redirect is not followed")
		})
	}
}

func TestSendPush_StopsAfterTenRedirects(t *testing.T) {
	p256dh, auth := pushKeys(t)
	var hits atomic.Int32
	var front *httptest.Server
	front = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		http.Redirect(w, r, front.URL, http.StatusTemporaryRedirect)
	}))
	defer front.Close()
	trustTestTLS(t, front)

	_, err := sendPush(context.Background(), front.URL, p256dh, auth, []byte(`{}`))

	require.ErrorContains(t, err, "307")
	assert.EqualValues(t, 10, hits.Load())
}

// pushKeys sets VAPID keys for the test and returns a subscription's.
func pushKeys(t *testing.T) (p256dh, auth string) {
	t.Helper()
	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	return testSubscriptionKeys(t)
}

// trustTestTLS has pushes accept an httptest TLS server's certificate, which
// every one of them shares, until the test ends.
func trustTestTLS(t *testing.T, srv *httptest.Server) {
	t.Helper()
	old := pushClient.Transport
	pushClient.Transport = srv.Client().Transport
	t.Cleanup(func() { pushClient.Transport = old })
}
