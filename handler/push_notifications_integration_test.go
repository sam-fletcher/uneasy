//go:build integration

package handler

// push_notifications_integration_test.go — DB-driven coverage for the
// Session 3 reconciler (adr/NOTIFICATIONS_PLAN.md): waitee transitions
// against a real driven game, off/enable-mid-wait, and the full
// send+advance / 410-prune flow against an httptest.Server relay.

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// TestReconcileWaitees_TracksWaiteeTransitions drives a fresh two-player game
// (notifications on for both accounts): the scene_setting focus player
// gets a timer; passing focus clears the old one and starts a new one for
// the new focus player.
func TestReconcileWaitees_TracksWaiteeTransitions(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rows, err := q.ListPendingNotificationsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, tg.Players[0].ID, rows[0].PlayerID)

	// Advance focus to players[1] and reconcile again: the old timer clears,
	// a fresh one starts for the new focus player.
	require.NoError(
		t,
		q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: tg.Game.ID, FocusPlayerID: &tg.Players[1].ID}),
	)
	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rows, err = q.ListPendingNotificationsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	assert.Equal(t, tg.Players[1].ID, rows[0].PlayerID, "old waitee's timer cleared, new waitee's timer started")
}

// TestReconcileWaitees_OffInsertsNothing_ThenEnablingMidWaitInserts: an
// account with notifications off never gets a timer row even while it's a named
// waitee; turning them on while still waiting picks it up on the next tick.
func TestReconcileWaitees_OffInsertsNothing_ThenEnablingMidWaitInserts(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0] // scene_setting focus player, per seedBase

	setNotifications(t, q, waitee.AccountID, false)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rows, err := q.ListPendingNotificationsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	assert.Empty(t, rows, "off → no timer, even though this player is the named waitee")

	setNotifications(t, q, waitee.AccountID, true)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rows, err = q.ListPendingNotificationsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, rows, 1, "enabling mid-wait inserts on the next reconcile tick")
	assert.Equal(t, waitee.ID, rows[0].PlayerID)
}

// TestReconcileWaitees_NobodyWaitingClearsEveryTimer exercises the pgx
// nil-vs-empty-slice pitfall directly: once nobody is named (ended phase),
// reconcile must delete every existing timer for the game, not leave them
// running because a nil slice got encoded as SQL NULL.
func TestReconcileWaitees_NobodyWaitingClearsEveryTimer(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rows, err := q.ListPendingNotificationsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, rows, 1)

	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: tg.Game.ID, Phase: "ended"}))
	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rows, err = q.ListPendingNotificationsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	assert.Empty(t, rows, "nobody waiting → every timer for the game is cleared")
}

// TestSendDueNotifications_SendsAndAdvances drives a full send: a due
// notification with a real (test-generated) subscription pointing at an
// httptest.Server relay gets sent, and the wait moves up its ladder.
func TestSendDueNotifications_SendsAndAdvances(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0]

	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	_, err = q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
		AccountID: waitee.AccountID, Endpoint: srv.URL, P256dh: p256dh, Auth: auth,
	})
	require.NoError(t, err)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	before, err := q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)

	_, execErr := pool.Exec(ctx,
		`UPDATE pending_notifications SET due_at = now() - interval '1 minute' WHERE player_id = $1`, waitee.ID)
	require.NoError(t, execErr)

	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())

	assert.Equal(t, 1, hits, "the relay received exactly one push")
	after, err := q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)
	assert.True(t, after.DueAt.Time.After(before.DueAt.Time), "the next reminder is scheduled further on")
	assert.EqualValues(t, 1, after.Step)
	assert.True(t, after.LastSentAt.Valid, "a push that went is dated")
}

// TestSendDueNotifications_PrunesOn410 exercises the dead-subscription path:
// a relay responding 410 Gone causes the push_subscriptions row to be
// deleted, while the pending_notifications row still moves up its ladder (not
// deleted) since notifications are still on.
func TestSendDueNotifications_PrunesOn410(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0]

	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusGone)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	sub, err := q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
		AccountID: waitee.AccountID, Endpoint: srv.URL, P256dh: p256dh, Auth: auth,
	})
	require.NoError(t, err)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	before, err := q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)
	_, execErr := pool.Exec(ctx,
		`UPDATE pending_notifications SET due_at = now() - interval '1 minute' WHERE player_id = $1`, waitee.ID)
	require.NoError(t, execErr)

	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())

	subs, err := q.ListPushSubscriptionsByAccount(ctx, waitee.AccountID)
	require.NoError(t, err)
	for _, s := range subs {
		assert.NotEqual(t, sub.ID, s.ID, "the 410'd subscription was pruned")
	}

	after, err := q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)
	assert.True(t, after.DueAt.Time.After(before.DueAt.Time),
		"the wait still moves on even with no subscriptions left")
}

// TestRunNotificationTick_EndedGameWithLeftoverRowGetsCleared is the
// regression test for the bug where a game ending mid-wait left its waitees'
// pending_notifications rows behind forever: ListGamesNeedingNotificationReconcile
// only walked non-ended games, so reconcileWaitees (which correctly clears
// every timer once ComputeWaitState returns WaitKindNobody for 'ended') never
// got a chance to run on this game again. Drives the full tick — not
// reconcileWaitees directly — so the game-selection query is exercised too. A
// real subscription behind an httptest relay confirms the ended game's due
// row is cleared without ever being sent.
func TestRunNotificationTick_EndedGameWithLeftoverRowGetsCleared(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0] // scene_setting focus player, per seedBase

	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	_, err = q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
		AccountID: waitee.AccountID, Endpoint: srv.URL, P256dh: p256dh, Auth: auth,
	})
	require.NoError(t, err)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rows, err := q.ListPendingNotificationsByGame(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, rows, 1, "waitee has a timer before the game ends")

	// Simulate the row falling due while the game is still live, then the
	// game ending before the next tick fires — the bug scenario.
	_, execErr := pool.Exec(ctx,
		`UPDATE pending_notifications SET due_at = now() - interval '1 minute' WHERE player_id = $1`, waitee.ID)
	require.NoError(t, execErr)
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: tg.Game.ID, Phase: "ended"}))

	RunNotificationTick(ctx, store, slog.Default(), noUse, time.Now())

	assert.Equal(t, 0, hits, "an ended game's leftover due row must never be sent")
	_, err = q.GetPendingNotification(ctx, waitee.ID)
	assert.ErrorIs(t, err, pgx.ErrNoRows, "ended game's leftover row is cleared, not left to fire forever")
}

// TestSendDueNotifications_SwitchedOffClearsAndSendsNothing: if notifications
// are turned off between insertion and send, there's nothing to send or
// schedule — the row is deleted outright.
func TestSendDueNotifications_SwitchedOffClearsAndSendsNothing(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0]
	sent := capturePushes(t)
	subscribeDevice(t, q, waitee.AccountID, "https://push.test/off")

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	_, execErr := pool.Exec(ctx,
		`UPDATE pending_notifications SET due_at = now() - interval '1 minute' WHERE player_id = $1`, waitee.ID)
	require.NoError(t, execErr)

	setNotifications(t, q, waitee.AccountID, false)

	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())

	assert.Empty(t, sent.all(), "off means off: nothing goes")
	_, err := q.GetPendingNotification(ctx, waitee.ID)
	assert.ErrorIs(t, err, pgx.ErrNoRows, "switched off at send time clears the row")
}

// TestSendDueNotifications_NothingAfterTheLastReminder: a table the group has
// drifted away from must not ping its last waitee forever, and the only things
// that ever clear a timer are the player acting and the game ending. Once five
// have counted the row is no longer selected — not sent, and left untouched, so
// it can still be read as exhausted.
func TestSendDueNotifications_NothingAfterTheLastReminder(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0]
	sent := capturePushes(t)
	subscribeDevice(t, q, waitee.AccountID, "https://push.test/last")

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	_, execErr := pool.Exec(ctx,
		`UPDATE pending_notifications SET step = $2, due_at = now() - interval '1 minute'
		 WHERE player_id = $1`, waitee.ID, reminderSteps)
	require.NoError(t, execErr)
	before, err := q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)

	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())

	assert.Empty(t, sent.all())
	after, err := q.GetPendingNotification(ctx, waitee.ID)
	require.NoError(t, err)
	assert.Equal(t, before, after, "the row is left as it was")
}

// TestReconcileWaitees_ActingStartsTheLadderAgain: a player who acts must get a
// genuinely new row rather than an aged one — otherwise a revived table would
// carry its old silence forward and under-remind (or not remind at all) the
// players who came back to it.
//
// This falls out of the reconciler's existing shape rather than needing a reset
// path of its own: leaving the waitee set deletes the row, and re-entering it
// inserts a fresh one.
func TestReconcileWaitees_ActingStartsTheLadderAgain(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now().Add(-20*24*time.Hour)))
	_, execErr := pool.Exec(ctx,
		`UPDATE pending_notifications SET step = 5 WHERE player_id = $1`, tg.Players[0].ID)
	require.NoError(t, execErr)

	// The wait ends (focus passes), then this player blocks the table again.
	require.NoError(
		t,
		q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: tg.Game.ID, FocusPlayerID: &tg.Players[1].ID}),
	)
	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	require.NoError(
		t,
		q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: tg.Game.ID, FocusPlayerID: &tg.Players[0].ID}),
	)
	slot := time.Now().Truncate(time.Second)
	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, slot))

	row, err := q.GetPendingNotification(ctx, tg.Players[0].ID)
	require.NoError(t, err)
	assert.EqualValues(t, 0, row.Step, "a new wait starts at the bottom of the ladder")
	assert.True(t, slot.Equal(row.FirstWaitingAt.Time), "and dates from the tick that saw it")
	assert.True(t, slot.Add(time.Hour).Equal(row.DueAt.Time), "with its first reminder an hour on")
}

// TestSendDueNotifications_MutedWaitIsNeverSent: the profile card's bell sets
// pending_notifications.muted, and a muted row is skipped by the send query
// while still being re-bumped by nothing at all — it simply sits there, silent,
// for as long as the wait lasts.
func TestSendDueNotifications_MutedWaitIsNeverSent(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)
	waitee := tg.Players[0] // scene_setting focus player, per seedBase

	priv, pub, err := webpush.GenerateVAPIDKeys()
	require.NoError(t, err)
	t.Cleanup(func() { SetVAPIDKeys("", "", "") })
	SetVAPIDKeys(pub, priv, "mailto:test@example.com")

	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	p256dh, auth := testSubscriptionKeys(t)
	_, err = q.UpsertPushSubscription(ctx, dbgen.UpsertPushSubscriptionParams{
		AccountID: waitee.AccountID, Endpoint: srv.URL, P256dh: p256dh, Auth: auth,
	})
	require.NoError(t, err)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	rowsAffected, err := q.SetPendingNotificationMuted(ctx, dbgen.SetPendingNotificationMutedParams{
		PlayerID: waitee.ID, Muted: true,
	})
	require.NoError(t, err)
	require.EqualValues(t, 1, rowsAffected)
	_, execErr := pool.Exec(ctx,
		`UPDATE pending_notifications SET due_at = now() - interval '1 minute' WHERE player_id = $1`, waitee.ID)
	require.NoError(t, execErr)

	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())
	assert.Equal(t, 0, hits, "a muted wait sends nothing")

	// Un-muting resumes it, without needing the timer rebuilt.
	_, err = q.SetPendingNotificationMuted(ctx, dbgen.SetPendingNotificationMutedParams{
		PlayerID: waitee.ID, Muted: false,
	})
	require.NoError(t, err)
	sendDueNotifications(ctx, store, slog.Default(), noUse, time.Now())
	assert.Equal(t, 1, hits, "un-muting resumes the same wait's reminders")
}

// TestReconcileWaitees_MuteSurvivesTicksButNotTheWait pins the two halves of
// the per-wait scope, which is the whole reason the flag lives on this row
// rather than on players:
//
//   - The reconciler runs every tick and must not clear a mute (its upsert is
//     ON CONFLICT DO NOTHING, so the row — flag and all — is left alone).
//   - When the table finally moves past this player their row is deleted, so
//     the next time it comes back to them they are audible again, with nobody
//     having had to remember to un-mute. A table that never moves stays quiet,
//     which is the case the bell exists for.
func TestReconcileWaitees_MuteSurvivesTicksButNotTheWait(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)

	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	_, err := q.SetPendingNotificationMuted(ctx, dbgen.SetPendingNotificationMutedParams{
		PlayerID: tg.Players[0].ID, Muted: true,
	})
	require.NoError(t, err)

	// Many ticks pass with the table still stuck on the same player.
	for range 3 {
		require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	}
	row, err := q.GetPendingNotification(ctx, tg.Players[0].ID)
	require.NoError(t, err)
	assert.True(t, row.Muted, "reconciling must not un-mute a wait that is still going")

	// The table moves on, then comes back round to them.
	require.NoError(
		t,
		q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: tg.Game.ID, FocusPlayerID: &tg.Players[1].ID}),
	)
	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))
	require.NoError(
		t,
		q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: tg.Game.ID, FocusPlayerID: &tg.Players[0].ID}),
	)
	require.NoError(t, reconcileWaitees(ctx, q, tg.Game.ID, time.Now()))

	row, err = q.GetPendingNotification(ctx, tg.Players[0].ID)
	require.NoError(t, err)
	assert.False(t, row.Muted, "a new wait is a new decision — the old mute must not carry over")
}

// TestSetPendingNotificationMuted_NoPendingRowMutesNothing: the game can move on
// between the profile page drawing a bell and the player tapping it. There is
// then nothing to silence, and the handler reports that rather than claiming a
// quiet it isn't keeping.
func TestSetPendingNotificationMuted_NoPendingRowMutesNothing(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 2)

	rowsAffected, err := q.SetPendingNotificationMuted(ctx, dbgen.SetPendingNotificationMutedParams{
		PlayerID: tg.Players[1].ID, Muted: true, // never a waitee, so never a row
	})
	require.NoError(t, err)
	assert.EqualValues(t, 0, rowsAffected)
}
