//go:build integration

package handler

// push_used_integration_test.go — a reminder or a ping for a table used in the
// last hour is skipped: what counts as sent, what stays listed, what is counted
// (owner, 2026-12-12).

import (
	"context"
	"log/slog"
	"maps"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// fakeUse stands in for the hub's memory of who used their table when.
type fakeUse map[int64]time.Time

func (f fakeUse) LastUsed(playerID int64) time.Time { return f[playerID] }
func (f fakeUse) Uses() map[int64]time.Time         { return maps.Clone(f) }
func (fakeUse) Moves() map[int64]time.Time          { return nil }

// noUse is a hub that has heard from nobody.
var noUse = fakeUse(nil)

func TestNotificationTick_ATableUsedWithinTheHourIsSkipped(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.used[g.waitee.ID] = slot.Add(-59 * time.Minute)

	g.tick(slot)
	g.tick(slot) // a second look at the same slot finds nothing left to skip

	assert.Empty(t, g.sent.all())
	row := g.row()
	assert.EqualValues(t, 1, row.Step, "it counts")
	assert.False(t, row.LastSentAt.Valid, "but nothing went")
	assert.True(t, g.at("13 20:15").Equal(row.DueAt.Time), "the next follows the ladder")
	assert.Equal(t, map[string]int64{"reminder_skipped_used": 1}, g.stats())

	assert.Equal(t, []string{"Mon 13 20:15"}, g.walk("13 11:45", "13 20:15"))
	assert.Equal(t, "Uneasy — still your move", g.sent.all()[0].payload.Title)
}

// A skip leaves the retinue's "Notified …" line on the last push that went.
func TestNotificationTick_ASkipKeepsTheLastSentTime(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	g.walk("13 10:15", "13 11:15")
	g.used[g.waitee.ID] = g.at("13 19:30")

	g.walk("13 11:45", "13 20:15")

	assert.Len(t, g.sent.all(), 1)
	row := g.row()
	assert.EqualValues(t, 2, row.Step)
	assert.True(t, g.at("13 11:15").Equal(row.LastSentAt.Time))
}

func TestNotificationTick_UseMoreThanAnHourOldSkipsNothing(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.used[g.waitee.ID] = slot.Add(-61 * time.Minute)
	g.exec(`UPDATE players SET last_active_at = $2 WHERE id = $1`, g.waitee.ID, slot.Add(-61*time.Minute))

	g.tick(slot)

	assert.Len(t, g.sent.all(), 1)
	assert.True(t, slot.Equal(g.row().LastSentAt.Time))
	assert.Empty(t, g.stats())
}

// After a deploy the hub remembers nothing; the stored "last here" still counts,
// and only for its own table.
func TestNotificationTick_LastActiveStandsInForTheHub(t *testing.T) {
	g := newLadderGame(t)
	_, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE players SET last_active_at = $2 WHERE id = $1`, g.waitee.ID, slot.Add(-30*time.Minute))

	g.tick(slot)

	require.Len(t, g.sent.all(), 1)
	assert.False(t, g.row().LastSentAt.Valid, "the table used")
	assert.True(t, slot.Equal(g.rowOf(bSeat.ID).LastSentAt.Time), "the account's other table")
}

// One table used and one not: one push naming both, and only the unused one's
// wait went.
func TestNotificationTick_AUsedTableIsStillListedInAnothersPush(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.used[g.waitee.ID] = slot.Add(-10 * time.Minute)

	g.tick(slot)

	got := g.sent.all()
	require.Len(t, got, 1)
	assert.Equal(t, "Uneasy — your move at 2 tables", got[0].payload.Title)
	assert.Contains(t, got[0].payload.Body, g.tg.Players[1].DisplayName)
	assert.Contains(t, got[0].payload.Body, b.Players[1].DisplayName)
	assert.EqualValues(t, 1, g.row().Step)
	assert.False(t, g.row().LastSentAt.Valid)
	assert.EqualValues(t, 1, g.rowOf(bSeat.ID).Step)
	assert.True(t, slot.Equal(g.rowOf(bSeat.ID).LastSentAt.Time))
	assert.Equal(t, map[string]int64{"reminder_skipped_used": 1}, g.stats())
}

// A skip is not a push: nothing rides on it.
func TestNotificationTick_ASkipCarriesNoRideAlong(t *testing.T) {
	g := newLadderGame(t)
	_, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
		bSeat.ID, slot.Add(time.Hour))
	g.used[g.waitee.ID] = slot.Add(-10 * time.Minute)

	g.tick(slot)

	assert.Empty(t, g.sent.all())
	assert.EqualValues(t, 1, g.row().Step)
	assert.EqualValues(t, 2, g.rowOf(bSeat.ID).Step)
}

// Nor on a due wait another tick took, leaving this one only its skip.
func TestAdvanceWaits_ASkipBesideATakenWaitCarriesNoRideAlong(t *testing.T) {
	g := newLadderGame(t)
	_, taken := g.secondTable()
	_, rider := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
		rider.ID, slot.Add(time.Hour))
	g.used[g.waitee.ID] = slot.Add(-10 * time.Minute)
	account := g.accounts(slot)[0]
	g.exec(`UPDATE pending_notifications SET step = 1 WHERE player_id = $1`, taken.ID)

	sendAccount(context.Background(), g.store, slog.Default(), g.used, account, nil, slot)

	assert.Empty(t, g.sent.all())
	assert.EqualValues(t, 1, g.row().Step, "the skip still counts")
	assert.EqualValues(t, 2, g.rowOf(rider.ID).Step)
}

// A ride-along is that table's reminder, so a table used lately skips it too: it
// counts with the push going anyway, which names it, and will not push later.
func TestNotificationTick_AUsedTablesRideAlongIsSkipped(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
		bSeat.ID, slot.Add(time.Hour))
	g.used[bSeat.ID] = slot.Add(-10 * time.Minute)

	g.tick(slot)

	require.Len(t, g.sent.all(), 1)
	got := g.sent.all()[0].payload
	assert.Equal(t, "Uneasy — your move at 2 tables", got.Title)
	assert.Contains(t, got.Body, b.Players[1].DisplayName, "still named")
	assert.True(t, slot.Equal(g.row().LastSentAt.Time), "the table not used")
	assert.EqualValues(t, 3, g.rowOf(bSeat.ID).Step, "it counts")
	assert.False(t, g.rowOf(bSeat.ID).LastSentAt.Valid, "but no reminder went for it")
	assert.Equal(t, map[string]int64{"reminder_skipped_used": 1}, g.stats())
}

// The same with a ping as the push it rides.
func TestNotificationTick_AUsedTablesRideAlongIsSkippedBesideAPing(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
		g.waitee.ID, slot.Add(time.Hour))
	g.exec(`UPDATE pending_notifications SET due_at = $2 WHERE player_id = $1`, bSeat.ID, slot.Add(5*time.Hour))
	g.used[g.waitee.ID] = slot.Add(-10 * time.Minute)
	pings := []*pingGroup{{playerID: bSeat.ID, gameID: b.Game.ID, authors: []string{"otto"}}}

	// Nothing is due: the ping is why the account's waits are read.
	rows, err := g.q.ListNotificationWaits(context.Background(), dbgen.ListNotificationWaitsParams{
		Slot: slotTime(slot), Steps: reminderSteps, PingAccountIds: []int64{g.waitee.AccountID},
	})
	require.NoError(t, err)
	sendAccount(context.Background(), g.store, slog.Default(), g.used, groupByAccount(rows, slot)[0], pings, slot)

	require.Len(t, g.sent.all(), 1)
	assert.EqualValues(t, 3, g.row().Step)
	assert.False(t, g.row().LastSentAt.Valid)
	assert.Equal(t, map[string]int64{"reminder_skipped_used": 1}, g.stats())
}

// With the due wait skipped as well there is no push, so a used table's
// would-be ride-along stays where it was.
func TestNotificationTick_NoPushLeavesAUsedRideAlongAlone(t *testing.T) {
	g := newLadderGame(t)
	_, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
		bSeat.ID, slot.Add(time.Hour))
	g.used[g.waitee.ID] = slot.Add(-10 * time.Minute)
	g.used[bSeat.ID] = slot.Add(-10 * time.Minute)

	g.tick(slot)

	assert.Empty(t, g.sent.all())
	assert.EqualValues(t, 1, g.row().Step)
	assert.EqualValues(t, 2, g.rowOf(bSeat.ID).Step)
	assert.Equal(t, map[string]int64{"reminder_skipped_used": 1}, g.stats())
}

func TestPingTick_ASkippedPingIsClaimedAndNeverSent(t *testing.T) {
	cases := map[string]func(ps *pingScene, used fakeUse){
		"the hub heard from them": func(ps *pingScene, used fakeUse) {
			used[ps.pid(1)] = time.Now().Add(-30 * time.Minute)
		},
		"they were last there": func(ps *pingScene, _ fakeUse) {
			_, err := ps.pool.Exec(context.Background(),
				`UPDATE players SET last_active_at = now() - interval '30 minutes' WHERE id = $1`, ps.pid(1))
			require.NoError(t, err)
		},
	}
	for name, use := range cases {
		t.Run(name, func(t *testing.T) {
			ps := newPingScene(t, 2)
			sent := ps.pingTick(t, 1)
			_, err := ps.pool.Exec(context.Background(),
				`INSERT INTO pending_notifications (player_id, game_id, due_at)
				 VALUES ($1, $2, now() + interval '5 hours')`, ps.pid(1), ps.tg.Game.ID)
			require.NoError(t, err)
			_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
			id := idOf(out)
			ps.age(t, id)
			used := fakeUse{}
			use(ps, used)

			sendDueNotifications(context.Background(), db.NewStore(ps.pool), slog.Default(), used, time.Now())

			assert.Empty(t, sent.all())
			assert.True(t, ps.announced(t, id, ps.pid(1)), "claimed: the skip was its one go")
			row, err := ps.q.GetPendingNotification(context.Background(), ps.pid(1))
			require.NoError(t, err)
			assert.False(t, row.LastSentAt.Valid, "nothing went, so the retinue's \"Notified …\" is not dated")

			// An hour and more later, with nothing to skip it.
			sendDueNotifications(context.Background(), db.NewStore(ps.pool), slog.Default(), noUse,
				time.Now().Add(2*time.Hour))
			for _, p := range sent.all() {
				assert.NotContains(t, p.payload.Body, "mentioned you")
			}
		})
	}
}

// A push sent for a ping doesn't turn into a reminder by naming a skipped wait.
func TestNotificationTick_ASkippedWaitDoesNotMakeAPingPushAReminder(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	g.exec(`UPDATE pending_notifications SET due_at = $2 WHERE player_id = $1`, bSeat.ID, slot.Add(5*time.Hour))
	g.used[g.waitee.ID] = slot.Add(-10 * time.Minute)
	pings := []*pingGroup{{playerID: bSeat.ID, gameID: b.Game.ID, authors: []string{"otto"}}}

	sendAccount(context.Background(), g.store, slog.Default(), g.used, g.accounts(slot)[0], pings, slot)

	require.Len(t, g.sent.all(), 1)
	got := g.sent.all()[0].payload
	assert.Equal(t, mentionTitle, got.Title)
	assert.Contains(t, got.Body, "Your move too")
}
