//go:build integration

// handler/ping_age_integration_test.go — a ping more than 7 days old is claimed
// and never sent (owner, 2026-12-24). It is stamped so it is not listed again,
// it does not date the "Notified …" line, it stays unread in the app, and it
// must not silence a newer ping to the same player in the same tick (skip is
// keyed by player, so the old ping is kept out of it). The pure age rule is in
// ping_age_test.go.

package handler

import (
	"context"
	"log/slog"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// tickSlot is a tick time, rounded to the microsecond the database keeps, so a
// ping written exactly pingMaxAge before it compares equal, not a nanosecond off.
func tickSlot() time.Time {
	return time.Now().Truncate(time.Microsecond)
}

// tickAt runs the notification tick at slot, not the clock.
func (ps *pingScene) tickAt(t *testing.T, slot time.Time) {
	t.Helper()
	sendDueNotifications(context.Background(), db.NewStore(ps.pool), slog.Default(), noUse, slot)
}

// setMentionAge sets when a post's mentions were written.
func (ps *pingScene) setMentionAge(t *testing.T, postID int64, written time.Time) {
	t.Helper()
	_, err := ps.pool.Exec(context.Background(),
		`UPDATE post_mentions SET created_at = $2 WHERE post_id = $1`, postID, written)
	require.NoError(t, err)
}

// waitDated reports whether the player's wait has a last-notified time.
func (ps *pingScene) waitDated(t *testing.T, playerID int64) bool {
	t.Helper()
	row, err := ps.q.GetPendingNotification(context.Background(), playerID)
	require.NoError(t, err)
	return row.LastSentAt.Valid
}

// unreadPosts counts the posts players[idx] has not read, as the app's count does.
func (ps *pingScene) unreadPosts(t *testing.T, idx int) int64 {
	t.Helper()
	rows, err := ps.q.CountUnreadPostsByAccount(context.Background(), dbgen.CountUnreadPostsByAccountParams{
		MinSeverity: model.SeverityDefault, AccountID: ps.tg.Players[idx].AccountID})
	require.NoError(t, err)
	for _, r := range rows {
		if r.ViewerID == ps.pid(idx) {
			return r.UnreadCount
		}
	}
	return 0
}

// addPendingWait gives players[idx] a wait with nothing sent, the usual state of
// a player the game is waiting on.
func (ps *pingScene) addPendingWait(t *testing.T, idx int) {
	t.Helper()
	_, err := ps.pool.Exec(context.Background(),
		`INSERT INTO pending_notifications (player_id, game_id, due_at) VALUES ($1, $2, now() + interval '5 hours')`,
		ps.pid(idx), ps.tg.Game.ID)
	require.NoError(t, err)
}

func TestPingAge_OldPingIsStampedAndNeverSent(t *testing.T) {
	ps := newPingScene(t, 3)
	sent := ps.pingTick(t, 1)
	ps.addPendingWait(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)
	slot := tickSlot()
	ps.setMentionAge(t, id, slot.Add(-8*24*time.Hour))
	unread := ps.unreadPosts(t, 1)

	ps.tickAt(t, slot)

	assert.Empty(t, sent.all(), "a ping more than 7 days old is never pushed")
	assert.True(t, ps.announced(t, id, ps.pid(1)), "stamped, so the tick does not list it again")
	assert.False(t, ps.waitDated(t, ps.pid(1)), "and it does not date the Notified line")
	assert.Equal(t, unread, ps.unreadPosts(t, 1), "it stays unread in the app")
}

func TestPingAge_ExactlySevenDaysStillGoes(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)
	slot := tickSlot()
	ps.setMentionAge(t, id, slot.Add(-7*24*time.Hour))

	ps.tickAt(t, slot)

	require.Len(t, sent.all(), 1, "exactly seven days old is still pushed")
	assert.True(t, ps.announced(t, id, ps.pid(1)))
}

// The age is counted to the tick's slot, not the clock: this ping was written
// just now, and is stale only at a tick eight days on.
func TestPingAge_JudgedAgainstTheTicksSlot(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)

	ps.tickAt(t, tickSlot().Add(8*24*time.Hour))

	assert.Empty(t, sent.all(), "eight days after it was written, at the slot, it is stale")
	assert.True(t, ps.announced(t, id, ps.pid(1)))
}

// An old ping and a new one to the same player, one tick: the new one still goes,
// and dates the wait; the old one is stamped and sends nothing.
func TestPingAge_AnOldAndANewPingToOnePlayerNeitherSilencesTheOther(t *testing.T) {
	ps := newPingScene(t, 3)
	sent := ps.pingTick(t, 1)
	ps.addPendingWait(t, 1)
	_, o := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	old := idOf(o)
	_, n := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	fresh := idOf(n)
	slot := tickSlot()
	ps.setMentionAge(t, old, slot.Add(-8*24*time.Hour))
	ps.setMentionAge(t, fresh, slot.Add(-2*time.Hour))

	ps.tickAt(t, slot)

	require.Len(t, sent.all(), 1, "the newer ping still goes, though the older one to the same player does not")
	assert.Equal(t, mentionTitle, sent.all()[0].payload.Title)
	assert.True(t, ps.announced(t, old, ps.pid(1)), "the old ping is stamped")
	assert.True(t, ps.announced(t, fresh, ps.pid(1)), "the new one is stamped as sent")
	assert.True(t, ps.waitDated(t, ps.pid(1)), "only the new ping, which was sent, dates the wait")
}

// A player who turns notifications back on after weeks away is not pushed the
// pings written while they were off: the tick never listed them, and once they
// are on, they are over 7 days old and stamped without a send.
func TestPingAge_TurnedBackOnAfterWeeksAwayIsNotPushedOldPings(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	accountID := ps.tg.Players[1].AccountID
	setNotifications(t, ps.pool, accountID, false)
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)
	ps.setMentionAge(t, id, tickSlot().Add(-21*24*time.Hour))

	ps.tickAt(t, tickSlot())
	assert.Empty(t, sent.all())
	assert.False(t, ps.announced(t, id, ps.pid(1)), "switched off: not listed, so untouched")

	setNotifications(t, ps.pool, accountID, true)
	slot := tickSlot()
	ps.tickAt(t, slot)

	assert.Empty(t, sent.all(), "switched back on after three weeks: the old ping is not pushed")
	assert.True(t, ps.announced(t, id, ps.pid(1)))
}

// A ping that passes its seventh day in the player's night is held, as every ping
// is, and stamped in the morning without a send.
func TestPingAge_PassesSevenDaysInQuietHoursIsStampedInTheMorning(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	ctx := context.Background()
	require.NoError(t, ps.q.UpdateAccountTimeZone(ctx, dbgen.UpdateAccountTimeZoneParams{
		ID: ps.tg.Players[1].AccountID, TimeZone: "Europe/London"}))
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)
	night := time.Date(2027, 1, 10, 2, 15, 0, 0, time.UTC) // 02:15 in London: quiet hours
	morning := time.Date(2027, 1, 10, 8, 15, 0, 0, time.UTC)
	ps.setMentionAge(t, id, night.Add(-7*24*time.Hour-time.Hour))

	ps.tickAt(t, night)
	assert.Empty(t, sent.all())
	assert.False(t, ps.announced(t, id, ps.pid(1)), "held through the night, still unannounced")

	ps.tickAt(t, morning)
	assert.Empty(t, sent.all(), "in the morning it is over seven days old: stamped, never sent")
	assert.True(t, ps.announced(t, id, ps.pid(1)))
}

// "Unread from here" re-arms a ping: the marker moves back before it, so the
// ping is selected again. Over seven days old, it is stamped and not pushed.
func TestPingAge_UnreadFromHereReArmsAnOldPingButDoesNotPushIt(t *testing.T) {
	ps := newPingScene(t, 2)
	sent := ps.pingTick(t, 1)
	ctx := context.Background()
	_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
	id := idOf(out)
	slot := tickSlot()
	ps.setMentionAge(t, id, slot.Add(-8*24*time.Hour))
	// Read it, so it is not due, then move the marker back before it.
	_, err := ps.q.UpdateReadMarker(ctx, dbgen.UpdateReadMarkerParams{
		RequestedID: id, GameID: ps.tg.Game.ID, PlayerID: ps.pid(1)})
	require.NoError(t, err)
	_, err = ps.q.RewindReadMarker(ctx, dbgen.RewindReadMarkerParams{PostID: id, PlayerID: ps.pid(1)})
	require.NoError(t, err)
	player, err := ps.q.GetPlayerByID(ctx, ps.pid(1))
	require.NoError(t, err)
	require.Less(t, player.LastReadPostID, id, "the post is unread again")

	ps.tickAt(t, slot)

	assert.Empty(t, sent.all(), "re-armed by Unread from here, but over seven days old: not pushed")
	assert.True(t, ps.announced(t, id, ps.pid(1)))
}
