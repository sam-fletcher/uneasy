//go:build integration

package handler

// push_ping_repeat_integration_test.go — after a push that named a ping at a
// table, pings there start no further push until the player uses the table or a
// day has passed (owner, 2026-12-27: DECISIONS, Notifications). The harness is
// reminder_ladder_integration_test.go's and push_one_per_table_integration_test.go's.

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// toldTable is a table that isn't waiting on the pinged player, who has had one
// push for a ping there, at 11:15 on the 13th.
func toldTable(t *testing.T) *ladderGame {
	t.Helper()
	g := newLadderGame(t)
	g.focus(g.tg, g.tg.Players[1])
	g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 10:05"))
	require.Equal(t, []string{"Mon 13 11:15"}, g.walk("13 10:15", "13 11:15"))
	return g
}

func TestPingRepeat_ASecondPingWaitsADay(t *testing.T) {
	cases := map[string]func(g *ladderGame){
		"at a table that isn't waiting": func(*ladderGame) {},
		"at a muted one": func(g *ladderGame) {
			muteSeat(g.t, g.q, g.waitee.ID, g.at("20 10:15"))
		},
	}
	for name, arrange := range cases {
		t.Run(name, func(t *testing.T) {
			g := toldTable(t)
			arrange(g)
			second := g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 11:30"))

			assert.Empty(t, g.walk("13 11:45", "14 10:45"))
			g.assertUnannounced(second)

			assert.Equal(t, []string{"Tue 14 11:15"}, g.walk("14 11:15", "16 12:15"), "once, a day after the first")
			g.assertAnnounced("14 11:15", second)
		})
	}
}

// The second ping is written at 12:30, so it is due at 13:45's check.
func TestPingRepeat_UsingTheTableLetsTheNextOneGo(t *testing.T) {
	lastHere := func(g *ladderGame, at string) {
		g.exec(`UPDATE players SET last_active_at = $2 WHERE id = $1`, g.waitee.ID, g.at(at))
	}
	cases := map[string]struct {
		use    func(g *ladderGame)
		pushes []string
	}{
		"the server heard from their page": {
			use:    func(g *ladderGame) { g.used[g.waitee.ID] = g.at("13 12:00") },
			pushes: []string{"Mon 13 13:45"},
		},
		"before the push had left": {
			use:    func(g *ladderGame) { g.used[g.waitee.ID] = g.at("13 11:16") },
			pushes: []string{"Mon 13 13:45"},
		},
		// A restarted server has only what is stored.
		"a visit, after a restart": {
			use:    func(g *ladderGame) { lastHere(g, "13 12:00") },
			pushes: []string{"Mon 13 13:45"},
		},
		"only a visit from before the push": {
			use: func(g *ladderGame) { lastHere(g, "13 09:00") },
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			g := toldTable(t)
			tc.use(g)
			g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 12:30"))

			assert.Equal(t, tc.pushes, g.walk("13 11:45", "13 14:45"))
		})
	}
}

// A held ping goes with a reminder about its table, and that push starts the day
// again.
func TestPingRepeat_AReminderNamesAHeldPing(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	otto := g.tg.Players[1]
	g.ping(g.tg, otto, g.waitee, g.at("13 10:05"))
	require.Equal(t, []string{"Mon 13 11:15"}, g.walk("13 10:15", "13 11:15"))

	held := g.ping(g.tg, otto, g.waitee, g.at("13 11:30"))
	require.Equal(t, []string{"Mon 13 20:15"}, g.walk("13 11:45", "13 20:15"), "the second reminder")
	assert.Contains(t, g.sent.all()[1].payload.Body, otto.DisplayName+" mentioned you")
	g.assertAnnounced("13 20:15", held)

	g.ping(g.tg, otto, g.waitee, g.at("13 20:30"))
	assert.Equal(t, []string{"Tue 14 20:15"}, g.walk("13 20:45", "14 20:45"),
		"a day after the reminder that named one, not after 11:15's")
}

// A held ping is not news for its table's first reminder, which keeps its hour
// and then names it.
func TestPingRepeat_AHeldPingBringsNoFirstReminder(t *testing.T) {
	g := toldTable(t)
	held := g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 11:30"))
	g.tick(g.at("13 11:45"))
	g.focus(g.tg, g.waitee) // first seen at 12:15, so due at 13:15

	assert.Equal(t, []string{"Mon 13 13:15"}, g.walk("13 12:15", "13 13:45"))
	g.assertAnnounced("13 13:15", held)
}

func TestPingRepeat_EachTableHasItsOwn(t *testing.T) {
	g := toldTable(t)
	b, bSeat := g.secondTable()
	g.focus(b, b.Players[1])
	held := g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 11:30"))
	other := g.ping(b, b.Players[1], bSeat, g.at("13 11:30"))

	assert.Equal(t, []string{"Mon 13 12:45"}, g.walk("13 11:45", "13 14:15"))
	g.assertAnnounced("13 12:45", other)
	g.assertUnannounced(held)
}

// A ping that was never pushed holds nothing back.
func TestPingRepeat_NothingPushedHoldsNothing(t *testing.T) {
	cases := map[string]struct {
		// written is when the first ping was; around it, the check at 11:15 goes.
		written       string
		before, after func(g *ladderGame)
	}{
		"the table was in use": {
			written: "13 10:05",
			before:  func(g *ladderGame) { g.used[g.waitee.ID] = g.at("13 10:30") },
			after:   func(*ladderGame) {},
		},
		"there was no device": {
			written: "13 10:05",
			before: func(g *ladderGame) {
				g.exec(`DELETE FROM push_subscriptions WHERE account_id = $1`, g.waitee.AccountID)
			},
			after: func(g *ladderGame) {
				subscribeDevice(g.t, g.q, g.waitee.AccountID, "https://push.test/again")
			},
		},
		"it was too old": {
			written: "05 10:05",
			before:  func(*ladderGame) {},
			after:   func(*ladderGame) {},
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			otto := g.tg.Players[1]
			g.focus(g.tg, otto)
			g.ping(g.tg, otto, g.waitee, g.at(tc.written))
			tc.before(g)
			require.Empty(t, g.walk("13 11:15", "13 11:15"))
			tc.after(g)
			g.ping(g.tg, otto, g.waitee, g.at("13 12:00"))

			assert.Equal(t, []string{"Mon 13 13:15"}, g.walk("13 11:45", "13 13:45"))
		})
	}
}
