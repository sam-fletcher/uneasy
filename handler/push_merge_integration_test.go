//go:build integration

package handler

// push_merge_integration_test.go — one push per account across tables: the
// design proposal's worked example, the ride-along, what is listed, "you're the
// last one" and the counts. The words themselves are in push_wording_test.go.

import (
	"bytes"
	"context"
	"log/slog"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/model"
)

// secondTable seats the waitee's account at another two-player table, which
// waits on them too.
func (g *ladderGame) secondTable() (testGame, dbgen.Player) {
	g.t.Helper()
	tg := newTestGame(g.t, g.q, 2)
	seat := tg.Players[0]
	g.exec(`UPDATE players SET account_id = $2 WHERE id = $1`, seat.ID, g.waitee.AccountID)
	seat.AccountID = g.waitee.AccountID
	return tg, seat
}

// rowOf is player's pending row.
func (g *ladderGame) rowOf(playerID int64) dbgen.PendingNotification {
	g.t.Helper()
	row, err := g.q.GetPendingNotification(context.Background(), playerID)
	require.NoError(g.t, err)
	return row
}

// focus moves the table's wait to player.
func (g *ladderGame) focus(tg testGame, player dbgen.Player) {
	g.t.Helper()
	require.NoError(g.t, g.q.SetFocusPlayer(context.Background(),
		dbgen.SetFocusPlayerParams{ID: tg.Game.ID, FocusPlayerID: &player.ID}))
}

func (g *ladderGame) stats() map[string]int64 {
	g.t.Helper()
	rows, err := g.pool.Query(context.Background(), `SELECT name, count FROM notification_stats`)
	require.NoError(g.t, err)
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var name string
		var n int64
		require.NoError(g.t, rows.Scan(&name, &n))
		out[name] = n
	}
	require.NoError(g.t, rows.Err())
	return out
}

// Design proposal §7's worked example. Table A waits from Monday 10:00, table B
// from Tuesday 10:00, and the usual hour is 21:00: two pushes on Tuesday, not
// three.
func TestNotificationTick_TwoTablesShareTheirPushes(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	a := g.tg
	// B is seated before A starts waiting, so keep it waiting on the other player
	// until Tuesday.
	b, bSeat := g.secondTable()
	g.focus(b, b.Players[1])

	require.Equal(t, []string{"Mon 13 11:15", "Mon 13 20:15"}, g.walk("13 10:15", "14 09:45"))
	monday := g.sent.all()
	assert.Equal(t, pushPayload{
		Title: "Uneasy — your move",
		Body:  "Waiting on you for an hour at the table with " + a.Players[1].DisplayName,
		Tag:   "game-" + itoa(a.Game.ID),
		URL:   "/table/" + itoa(a.Game.ID),
		Badge: new(1),
	}, monday[0].payload, "one table: its own tag and link")

	g.focus(b, bSeat)
	g.exec(`UPDATE accounts SET last_moved_at = $2 WHERE id = $1`, g.waitee.AccountID, g.at("01 21:00"))

	tuesday := g.walk("14 10:15", "14 23:45")

	assert.Equal(t, []string{"Tue 14 11:15", "Tue 14 20:15"}, tuesday)
	got := g.sent.all()[2:]
	require.Len(t, got, 2)
	assert.Equal(t, pushPayload{
		Title: "Uneasy — your move at 2 tables",
		Body: "Waiting a day with " + a.Players[1].DisplayName +
			" · an hour with " + b.Players[1].DisplayName,
		Tag:   "tables",
		URL:   "/profile",
		Badge: new(2),
	}, got[0].payload, "B's first reminder lists both")
	assert.Equal(t,
		"Waiting a day with "+a.Players[1].DisplayName+" · 10 hours with "+b.Players[1].DisplayName,
		got[1].payload.Body, "B's second reminder, carrying A's third")

	aRow, bRow := g.rowOf(g.waitee.ID), g.rowOf(bSeat.ID)
	assert.EqualValues(t, 3, aRow.Step, "A's third went with it, an hour early")
	assert.True(t, g.at("14 20:15").Equal(aRow.LastSentAt.Time))
	assert.True(t, g.at("16 21:00").Equal(aRow.DueAt.Time), "A's fourth is still day 3")
	assert.EqualValues(t, 2, bRow.Step)
}

// A first reminder goes on time: never early with another table's push.
func TestNotificationTick_AFirstReminderIsNeverPulledForward(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	b, bSeat := g.secondTable()
	g.focus(b, b.Players[1])
	g.tick(g.at("13 10:15"))
	g.focus(b, bSeat)

	// B is first seen at 10:45, so its first reminder is 11:45. A's goes at 11:15.
	pushes := g.walk("13 10:45", "13 12:15")

	assert.Equal(t, []string{"Mon 13 11:15", "Mon 13 11:45"}, pushes)
	first := g.sent.all()[0].payload
	assert.Equal(t, "Uneasy — your move at 2 tables", first.Title, "B is listed")
	assert.EqualValues(t, 1, g.rowOf(bSeat.ID).Step, "but its reminder waited for 11:45")
}

func TestNotificationTick_AMutedOrEndedTableIsNotListed(t *testing.T) {
	g := newLadderGame(t)
	_, muted := g.secondTable()
	ended, endedSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	muteSeat(t, g.q, muted.ID, g.at("20 10:15"))

	// The ended game's row is cleared by the reconcile, so end it between that
	// and the send, as a finale landing mid-tick would.
	require.NoError(t, g.q.SetGamePhase(context.Background(),
		dbgen.SetGamePhaseParams{ID: ended.Game.ID, Phase: model.PhaseEnded}))
	sendDueNotifications(context.Background(), g.store, slog.Default(), noUse, g.at("13 11:15"))

	got := g.sent.all()
	require.Len(t, got, 1)
	assert.Equal(t, "Uneasy — your move", got[0].payload.Title)
	assert.Equal(t, "game-"+itoa(g.tg.Game.ID), got[0].payload.Tag)
	assert.EqualValues(t, 0, g.rowOf(muted.ID).Step)
	assert.EqualValues(t, 0, g.rowOf(endedSeat.ID).Step)
}

// One push can count two reminders (after downtime, or a ride-along), and the
// words follow the count after it.
func TestNotificationTick_ARideAlongSaysWhenItIsTheLast(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	_, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	// A: due now. B: had four, its last falls due in three hours.
	g.exec(`UPDATE pending_notifications SET step = 4, due_at = $2, first_waiting_at = $3 WHERE player_id = $1`,
		bSeat.ID, g.at("13 14:15"), g.at("06 10:15"))

	g.tick(g.at("13 11:15"))

	got := g.sent.all()
	require.Len(t, got, 1)
	assert.Contains(t, got[0].payload.Body, "7 days with ")
	assert.Contains(t, got[0].payload.Body, "(last reminder for this move)")
	assert.EqualValues(t, reminderSteps, g.rowOf(bSeat.ID).Step)
}

// shakeUpTable is a three-player Shake-Up with a spend open by the third seat,
// which the other two must react to. The first of them is the watched waitee.
func shakeUpTable(t *testing.T) (g *ladderGame, oneActs func()) {
	t.Helper()
	g = newLadderGame(t)
	ctx := context.Background()
	seeded, err := gametest.SeedShakeUp(ctx, g.q,
		[]string{"a-" + randSuffix(), "b-" + randSuffix(), "c-" + randSuffix()},
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(2))
	require.NoError(t, err)
	g.tg = testGame{Game: seeded.Game, Players: seeded.Players}
	g.watch(seeded.Players[0])
	spend, err := g.q.CreateShakeUpSpend(ctx, dbgen.CreateShakeUpSpendParams{
		GameID: seeded.Game.ID, PlayerID: seeded.Players[2].ID,
		Category: gamepkg.ShakeUpCategoryEsteem, OptionKey: "bump_knowledge", BaseCost: 1,
	})
	require.NoError(t, err)
	return g, func() {
		_, pickErr := g.q.CreateShakeUpPick(ctx, dbgen.CreateShakeUpPickParams{
			SpendID: spend.ID, Round: spend.Round, PlayerID: seeded.Players[1].ID, Move: 0,
		})
		require.NoError(t, pickErr)
	}
}

// prologueTable is a Prologue round that both players owe.
func prologueTable(t *testing.T) (g *ladderGame, oneActs func()) {
	t.Helper()
	g = newLadderGame(t)
	g.exec(`UPDATE games SET phase = 'prologue' WHERE id = $1`, g.tg.Game.ID)
	return g, func() {
		_, err := g.q.CreatePrologueChoice(context.Background(), dbgen.CreatePrologueChoiceParams{
			GameID: g.tg.Game.ID, PlayerID: g.tg.Players[1].ID,
			TurnNumber: 1, SheetType: "titles", TileID: "t1",
		})
		require.NoError(t, err)
	}
}

// endgameVoteTable has the end-game vote open, owed by both players.
func endgameVoteTable(t *testing.T) (g *ladderGame, oneActs func()) {
	t.Helper()
	g = newLadderGame(t)
	g.exec(`UPDATE games SET ending_vote_open = TRUE, current_row = $2 WHERE id = $1`,
		g.tg.Game.ID, endgameVoteRow)
	return g, func() {
		require.NoError(t, g.q.CastEndingVote(context.Background(), dbgen.CastEndingVoteParams{
			GameID: g.tg.Game.ID, PlayerID: g.tg.Players[1].ID, Mode: EndingModeSmoothLanding,
		}))
	}
}

// loneReactorTable is shakeUpTable with no token left for the other player to
// react with, so the waitee was the only one ever asked.
func loneReactorTable(t *testing.T) (g *ladderGame, oneActs func()) {
	t.Helper()
	g, _ = shakeUpTable(t)
	g.exec(`UPDATE players SET shake_up_tokens = 0 WHERE id = $1`, g.tg.Players[1].ID)
	return g, func() {}
}

// One player owes a step; whether the others have acted decides the words.
func TestNotificationTick_SaysYoureTheLastOne(t *testing.T) {
	cases := map[string]struct {
		table func(t *testing.T) (*ladderGame, func())
		// seenBoth: a tick runs while both still owe.
		seenBoth, want bool
	}{
		"a Shake-Up reaction, seen owed by both":      {table: shakeUpTable, seenBoth: true, want: true},
		"a Shake-Up reaction, the other quick to act": {table: shakeUpTable, want: true},
		"a Shake-Up reaction nobody else was asked":   {table: loneReactorTable},
		"a Prologue round":                            {table: prologueTable, want: true},
		"the end-game vote":                           {table: endgameVoteTable, seenBoth: true, want: true},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			g, oneActs := tc.table(t)
			g.movedAt("01 21:00")
			if tc.seenBoth {
				g.tick(g.at("13 10:15"))
				require.EqualValues(t, 0, g.row().Step)
			}
			oneActs()

			g.walk("13 10:45", "14 23:45")

			got := g.sent.all()
			require.Len(t, got, 3)
			assert.NotContains(t, got[0].payload.Body, "last one")
			assert.NotContains(t, got[1].payload.Body, "last one", "not before the third reminder")
			if tc.want {
				assert.Contains(t, got[2].payload.Body, "You're the last one")
			} else {
				assert.NotContains(t, got[2].payload.Body, "last one")
			}
		})
	}
}

// A reactor who was the last to react and then has the next announcement is in
// a new step: the Shake-Up names both under one kind.
func TestReconcileWaitees_AReactorWhoThenAnnouncesIsNotTheLastOne(t *testing.T) {
	g, oneActs := shakeUpTable(t)
	g.tick(g.at("13 10:15"))
	oneActs()
	g.tick(g.at("13 10:45"))
	require.True(t, g.row().LastOne)

	g.exec(`UPDATE shake_up_spends SET abandoned_at = now() WHERE game_id = $1`, g.tg.Game.ID)
	g.exec(`UPDATE players SET shake_up_tokens = 0 WHERE game_id = $1 AND id <> $2`, g.tg.Game.ID, g.waitee.ID)
	g.tick(g.at("13 11:15"))

	assert.False(t, g.row().LastOne)
}

// Both guests owe a turn, then one rolls and the game waits on their choice
// alone. The other hasn't taken a turn, so the roller is not the last one.
func TestReconcileWaitees_ARollingGuestIsNotTheLastOne(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	roller := (hostIdx + 1) % len(h.tg.Players)
	rollerID := h.tg.Players[roller].ID
	ctx := context.Background()
	require.NoError(t, reconcileWaitees(ctx, h.q, h.tg.Game.ID, time.Now()))

	h.forceRoll(hfStartRoll(t, h, plan.ID, roller), "make", 0)
	h.assertWaitees("the roller alone, choosing their make", model.RowStateAwaitFestivityGuestTurn, rollerID)
	require.NoError(t, reconcileWaitees(ctx, h.q, h.tg.Game.ID, time.Now()))

	row, err := h.q.GetPendingNotification(ctx, rollerID)
	require.NoError(t, err)
	assert.False(t, row.LastOne)
}

// A wait that ends is counted once, under the reminder it ended after; a dead
// subscription once when it is pruned.
func TestNotificationTick_CountsEndedWaitsAndPrunedSubscriptions(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	other := g.tg.Players[1]
	g.walk("13 10:15", "13 11:15")

	g.focus(g.tg, other)
	g.tick(g.at("13 11:45"))
	g.tick(g.at("13 12:15"))
	assert.Equal(t, map[string]int64{"wait_ended_after_1": 1}, g.stats())

	// The other player has no device: their reminder counts, apart.
	g.walk("13 12:45", "13 12:45")
	g.focus(g.tg, g.waitee)
	g.tick(g.at("13 13:15"))
	assert.Equal(t,
		map[string]int64{"wait_ended_after_1": 1, "wait_ended_after_1_no_push": 1}, g.stats())

	// Acted on before any reminder.
	g.focus(g.tg, other)
	g.tick(g.at("13 13:45"))
	assert.EqualValues(t, 1, g.stats()["wait_ended_after_0"])
}

func TestDeliverPush_CountsAPrunedSubscriptionOnce(t *testing.T) {
	g := newLadderGame(t)
	sendPushFunc = func(context.Context, string, string, string, []byte) (bool, error) { return true, nil }
	var id int64
	require.NoError(t, g.pool.QueryRow(context.Background(),
		`SELECT id FROM push_subscriptions WHERE account_id = $1`, g.waitee.AccountID).Scan(&id))
	subs := []dueSub{{id: id}}
	savedAgo := func(ago string) {
		g.exec(`UPDATE push_subscriptions SET created_at = now() - $2::text::interval WHERE id = $1`, id, ago)
	}

	// Saved in the last minute, it is kept: a reminder or a ping can find a new
	// device before the push service knows it.
	savedAgo("50 seconds")
	deliverPush(context.Background(), db.NewStore(g.pool), slog.Default(), subs, []byte(`{}`))
	assert.Empty(t, g.stats())
	savedAgo("70 seconds")

	deliverPush(context.Background(), db.NewStore(g.pool), slog.Default(), subs, []byte(`{}`))
	deliverPush(context.Background(), db.NewStore(g.pool), slog.Default(), subs, []byte(`{}`))

	assert.Equal(t, map[string]int64{"subscription_gone": 1}, g.stats())
}

// A push service's "gone" for a device saved over a minute ago removes the device
// and logs the removal, once. For one saved in the last minute the row is kept
// and nothing is logged here (its callers log that). The endpoint's path never
// appears in the line.
func TestPushOne_LogsARemovedDeviceAndNotAJustSavedOne(t *testing.T) {
	g := newLadderGame(t)
	previous := sendPushFunc
	sendPushFunc = func(context.Context, string, string, string, []byte) (bool, error) { return true, nil }
	t.Cleanup(func() { sendPushFunc = previous })

	var id int64
	require.NoError(t, g.pool.QueryRow(context.Background(),
		`SELECT id FROM push_subscriptions WHERE account_id = $1`, g.waitee.AccountID).Scan(&id))
	sub := dueSub{id: id, endpoint: "https://push.example.test/SECRET-PATH-TOKEN"}
	savedAgo := func(ago string) {
		g.exec(`UPDATE push_subscriptions SET created_at = now() - $2::text::interval WHERE id = $1`, id, ago)
	}

	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	store := db.NewStore(g.pool)

	savedAgo("50 seconds")
	assert.Equal(t, pushNotKnownYet, pushOne(context.Background(), store, logger, sub, []byte(`{}`)))
	assert.NotContains(t, logs.String(), "device gone, removed")

	savedAgo("70 seconds")
	assert.Equal(t, pushGone, pushOne(context.Background(), store, logger, sub, []byte(`{}`)))

	out := logs.String()
	assert.Equal(t, 1, strings.Count(out, "device gone, removed"))
	assert.Contains(t, out, "subscription_id="+strconv.FormatInt(id, 10))
	assert.Contains(t, out, "push_host=push.example.test")
	assert.NotContains(t, out, "SECRET-PATH-TOKEN")
}

// accounts reads the accounts a tick at slot would push to.
func (g *ladderGame) accounts(slot time.Time) []*accountWaits {
	g.t.Helper()
	rows, err := g.q.ListNotificationWaits(context.Background(), dbgen.ListNotificationWaitsParams{
		Slot: slotTime(slot), Steps: reminderSteps,
	})
	require.NoError(g.t, err)
	return groupByAccount(rows, slot)
}

// Two ticks that both read the same due wait: only one claims it, so only one
// sends and the ladder moves once.
func TestAdvanceWaits_AnOverlappingTickClaimsNothing(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	account := g.accounts(slot)[0]

	sendAccount(context.Background(), g.store, slog.Default(), noUse, account, nil, slot)
	sendAccount(context.Background(), g.store, slog.Default(), noUse, account, nil, slot)

	assert.Len(t, g.sent.all(), 1)
	assert.EqualValues(t, 1, g.row().Step)
}

// A wait that ended and was re-made between the read and the claim is at the
// same step, but it is not the wait that came due.
func TestAdvanceWaits_AReMadeWaitIsNotClaimed(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	slot := g.at("13 11:15")
	account := g.accounts(slot)[0]
	g.exec(`UPDATE pending_notifications SET first_waiting_at = $2 WHERE player_id = $1`, g.waitee.ID, slot)

	sendAccount(context.Background(), g.store, slog.Default(), noUse, account, nil, slot)

	assert.Empty(t, g.sent.all())
	assert.EqualValues(t, 0, g.row().Step)
}

// Another tick took the due wait: the ride-along doesn't move, and nothing goes
// for it alone. With a ping of this tick's own there is a push, and it rides.
func TestAdvanceWaits_ARideAlongGoesOnlyWithAPush(t *testing.T) {
	for name, pinged := range map[string]bool{"nothing else to send": false, "a ping to send": true} {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			b, bSeat := g.secondTable()
			g.tick(g.at("13 10:15"))
			slot := g.at("13 11:15")
			g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
				bSeat.ID, slot.Add(time.Hour))
			account := g.accounts(slot)[0]
			g.exec(`UPDATE pending_notifications SET step = 1 WHERE player_id = $1`, g.waitee.ID)
			var pings []*pingGroup
			if pinged {
				pings = []*pingGroup{{playerID: bSeat.ID, gameID: b.Game.ID, authors: []string{"otto"}}}
			}

			sendAccount(context.Background(), g.store, slog.Default(), noUse, account, pings, slot)

			if pinged {
				assert.Len(t, g.sent.all(), 1)
				assert.EqualValues(t, 3, g.rowOf(bSeat.ID).Step)
				return
			}
			assert.Empty(t, g.sent.all())
			assert.EqualValues(t, 2, g.rowOf(bSeat.ID).Step)
			assert.False(t, g.rowOf(bSeat.ID).LastSentAt.Valid)
		})
	}
}

// A wait's tablemates come with its row, in seat order, the recipient left out.
func TestNotificationTick_NamesTheSeatedTablemates(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	tg := newTestGame(t, q, 5)
	waitee := tg.Players[2]
	require.NoError(t, q.SetFocusPlayer(ctx,
		dbgen.SetFocusPlayerParams{ID: tg.Game.ID, FocusPlayerID: &waitee.ID}))
	sent := capturePushes(t)
	subscribeDevice(t, q, waitee.AccountID, "https://push.test/names")
	start := time.Date(2027, 12, 13, 10, 15, 0, 0, time.UTC)

	RunNotificationTick(ctx, db.NewStore(pool), slog.Default(), noUse, start)
	RunNotificationTick(ctx, db.NewStore(pool), slog.Default(), noUse, start.Add(time.Hour))

	require.Len(t, sent.all(), 1)
	assert.Equal(t,
		"Waiting on you for an hour at the table with "+
			tg.Players[0].DisplayName+", "+tg.Players[1].DisplayName+" and 2 others",
		sent.all()[0].payload.Body)
}
