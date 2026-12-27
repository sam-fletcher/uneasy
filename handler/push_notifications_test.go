package handler

// push_notifications_test.go — DB-free coverage for the pure pieces of the
// notification tick: payload encoding and the raw send/prune HTTP mechanics
// (mirrors notify_test.go's split between formatDiscordMessage and
// NotifyDiscord). When reminders go is in reminder_ladder_test.go; waitee
// reconciliation and the full send flow need a database and live in
// push_notifications_integration_test.go.

import (
	"context"
	"net/http"
	"net/http/httptest"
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
// if something is going anyway. A first reminder is never pulled forward, and a
// wait that has had its last is never due.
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

	assert.Equal(t, []int64{1, 2}, players(account(1, withDue...).remindable(slot, false, nil)))
	assert.Equal(t, []int64{2}, players(account(1, others...).remindable(slot, true, nil)), "a ping is a push to ride")
	assert.Empty(t, account(1, others...).remindable(slot, false, nil), "nothing is going, so nothing rides")
	assert.Equal(t, []int64{1}, players(account(0, withDue...).remindable(slot, false, nil)), "no device, no push")
	assert.Empty(t, account(1, withDue...).remindable(slot, false, map[int64]bool{1: true}),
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
