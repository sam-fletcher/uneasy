//go:build integration

package handler

// moved_wait_integration_test.go — a wait that ends and begins again between two
// checks (DECISIONS, Notifications: a move ends its player's ladder). The moves
// are real requests. The slots are around the real time, not the ladder tests'
// fixed dates, because a move is dated by the server's clock.

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// movesGame follows one seat's reminders while requests are made at its table.
type movesGame struct {
	*postsHarness

	g    *ladderGame
	seat int
	// now is just before the test's first move; every tick is a time from it.
	now time.Time
}

// followSeat gives seat a device, with no time zone (so no quiet hours) and
// nothing to say they used the table lately (so nothing is skipped).
func followSeat(t *testing.T, h *postsHarness, seat int) *movesGame {
	t.Helper()
	g := &ladderGame{
		t: t, pool: h.pool, q: h.q, store: db.NewStore(h.pool), tg: h.tg,
		sent: capturePushes(t), waitee: h.tg.Players[seat],
	}
	subscribeDevice(t, h.q, g.waitee.AccountID, "https://push.test/moves")
	g.exec(`UPDATE push_subscriptions SET created_at = now() - interval '30 days'`)
	g.exec(`UPDATE players SET last_active_at = NULL`)
	return &movesGame{postsHarness: h, g: g, seat: seat, now: time.Now().Truncate(time.Second)}
}

func (mg *movesGame) tickWith(store *db.Store, offset time.Duration) {
	RunNotificationTick(context.Background(), store, slog.Default(), mg.manager, mg.now.Add(offset))
}

func (mg *movesGame) tick(offset time.Duration) { mg.tickWith(mg.g.store, offset) }

// climb walks the wait that is there to its second reminder.
func (mg *movesGame) climb() {
	mg.t.Helper()
	for _, at := range []time.Duration{-24 * time.Hour, -23 * time.Hour, -14 * time.Hour} {
		mg.tick(at)
	}
	require.EqualValues(mg.t, 2, mg.g.row().Step, "the wait has had two reminders")
}

// move is a request by seat that must be accepted.
func (mg *movesGame) move(seat int, method, path string, body any) {
	mg.t.Helper()
	code, out := mg.do(method, seat, path, body)
	require.Truef(mg.t, code >= 200 && code < 300, "%s %s: %d %v", method, path, code, out)
}

// turn is seat's whole turn: a scene, its end, and a refresh, which passes focus.
func (mg *movesGame) turn(seat int) {
	mg.t.Helper()
	mg.move(seat, http.MethodPost, mg.tablePath("/scenes"), map[string]any{
		"situation": "A long evening.", "location_custom": "The Mill", "time_elapsed": "moments",
	})
	mg.move(seat, http.MethodPost, mg.tablePath("/end-scene"), map[string]any{"record_line": "They spoke."})
	mg.move(seat, http.MethodPost, mg.tablePath("/refresh-assets"), map[string]any{"asset_ids": []int64{}})
}

// rename is a small move that leaves the table waiting as it was.
func (mg *movesGame) rename(seat int) {
	mg.t.Helper()
	peer := createTestPeer(mg.t, mg.q, mg.tg.Game.ID, mg.pid(seat), "Lady Ash", false)
	mg.move(seat, http.MethodPut, "/api/assets/"+strconv.FormatInt(peer.ID, 10), map[string]any{"name": "Lady Ashe"})
}

// assertFresh is that the check at offset left a ladder begun at that check.
func (mg *movesGame) assertFresh(offset time.Duration) {
	mg.t.Helper()
	row := mg.g.row()
	assert.EqualValues(mg.t, 0, row.Step)
	assert.True(mg.t, mg.now.Add(offset).Equal(row.FirstWaitingAt.Time), "waiting since %s", row.FirstWaitingAt.Time)
	assert.False(mg.t, row.LastSentAt.Valid, "nothing has been sent about this wait")
}

// A turn taken and handed back between two checks: the next one starts a new
// ladder, which sends its first reminder an hour on, in a first reminder's words.
func TestMovedWait_ATurnTakenAndHandedBack(t *testing.T) {
	mg := followSeat(t, newPostsHarness(t, 2), 0)
	mg.climb()

	mg.turn(0)
	mg.turn(1)
	mg.tick(30 * time.Minute)

	mg.assertFresh(30 * time.Minute)
	assert.Len(t, mg.g.sent.all(), 2, "nothing goes for the new wait yet")
	assert.EqualValues(t, 1, mg.g.stats()["wait_ended_after_2"], "the old wait is counted once")
	var lastMoved time.Time
	require.NoError(t, mg.pool.QueryRow(context.Background(),
		`SELECT last_moved_at FROM accounts WHERE id = $1`, mg.g.waitee.AccountID).Scan(&lastMoved))
	assert.True(t, mg.now.Add(30*time.Minute).Equal(lastMoved), "the move dates their usual hour")

	// The move is older than the new row, so the next check leaves it alone.
	before := mg.g.row()
	mg.tick(time.Hour)
	assert.Equal(t, before, mg.g.row())

	mg.tick(90 * time.Minute)
	all := mg.g.sent.all()
	require.Len(t, all, 3)
	assert.Equal(t, "Uneasy — your move", all[2].payload.Title)
	assert.Contains(t, all[2].payload.Body, "Waiting on you for an hour")
}

// "Nothing to add" and its undo: the same scene, and nothing posted.
func TestMovedWait_APressAndItsUndo(t *testing.T) {
	ps := newPingScene(t, 2)
	mg := followSeat(t, ps.postsHarness, 1)
	mg.climb()

	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", true))
	require.Equal(t, http.StatusOK, ps.answer(t, 1, "nothing_to_add", false))
	mg.tick(30 * time.Minute)

	mg.assertFresh(30 * time.Minute)
}

// Chat is not a move, but an in-character line in a turn scene is.
func TestMovedWait_AnInCharacterLine(t *testing.T) {
	// The wait after the scene isn't a scene wait, so the line itself has to
	// have been remembered.
	t.Run("then the turn comes to them", func(t *testing.T) {
		ps := newPingScene(t, 2)
		mg := followSeat(t, ps.postsHarness, 1)
		mg.climb()

		ps.speak(t, 1, ps.claimed, "Aye.")
		mg.move(0, http.MethodPost, mg.tablePath("/end-scene"), map[string]any{"record_line": "They spoke."})
		mg.move(0, http.MethodPost, mg.tablePath("/refresh-assets"), map[string]any{"asset_ids": []int64{}})
		mg.tick(30 * time.Minute)

		mg.assertFresh(30 * time.Minute)
	})

	// A ping calls its target back to the scene, and is still only chat.
	t.Run("but table-talk that pings is not", func(t *testing.T) {
		ps := newPingScene(t, 2)
		mg := followSeat(t, ps.postsHarness, 1)
		mg.climb()
		before := mg.g.row()

		ps.talk(t, 1, "psst "+tokP(ps.pid(0)))
		mg.tick(30 * time.Minute)

		assert.Equal(t, before, mg.g.row())
	})

	// The scene's own mark and the move both end this wait: once.
	t.Run("then they are answered in it", func(t *testing.T) {
		ps := newPingScene(t, 2)
		mg := followSeat(t, ps.postsHarness, 1)
		mg.climb()

		ps.speak(t, 1, ps.claimed, "Aye.")
		ps.speak(t, 0, ps.mine, "Nay.")
		mg.tick(30 * time.Minute)

		mg.assertFresh(30 * time.Minute)
		assert.Equal(t, map[string]int64{"wait_ended_after_2": 1}, mg.g.stats())
		before := mg.g.row()
		mg.tick(time.Hour)
		assert.Equal(t, before, mg.g.row())
	})
}

// What the player didn't do, and what they did that was no move, leaves the
// ladder where it was.
func TestMovedWait_WhatLeavesTheLadderAlone(t *testing.T) {
	for name, act := range map[string]func(*movesGame){
		"a chat line": func(mg *movesGame) {
			mg.move(0, http.MethodPost, mg.tablePath("/posts"), map[string]any{"body": "brb"})
		},
		"a visit": func(mg *movesGame) {
			mg.move(0, http.MethodPost, mg.tablePath("/activity"), nil)
		},
		"another player's move": func(mg *movesGame) { mg.rename(1) },
		"a refused move": func(mg *movesGame) {
			code, out := mg.do(http.MethodPost, 0, mg.tablePath("/pass-focus"), nil)
			require.Equalf(mg.t, http.StatusConflict, code, "%v", out)
		},
	} {
		t.Run(name, func(t *testing.T) {
			mg := followSeat(t, newPostsHarness(t, 2), 0)
			mg.climb()
			before := mg.g.row()

			act(mg)
			mg.tick(30 * time.Minute)

			assert.Equal(t, before, mg.g.row())
		})
	}
}

// A mute, its end and a restart from the Profile start the ladder again by their
// own rules (handler/mute.go). The wait is the same one, so how long the table
// has waited stays.
func TestMovedWait_MutesAndRestartsKeepTheWait(t *testing.T) {
	for name, act := range map[string]func(*movesGame){
		"a mute and Unmute": func(mg *movesGame) {
			mg.move(0, http.MethodPost, mg.tablePath("/reminder-mute"), map[string]any{"days": 3})
			mg.move(0, http.MethodPost, mg.tablePath("/reminder-mute"), map[string]any{"unmute": true})
		},
		"a mute running out": func(mg *movesGame) {
			muteSeat(mg.t, mg.q, mg.pid(0), mg.now.Add(10*time.Minute))
		},
		"restart reminders": func(mg *movesGame) {
			// The fourth and fifth reminders fall due on a date, at the time of day of the
			// tick that sent the one before (no move or visit to date a usual hour), so up to
			// 4 and 8 whole days after the wait began: -144h and -47h are past both from any
			// start.
			for _, hours := range []int{-240, -239, -230, -190, -144, -47} {
				mg.tick(time.Duration(hours) * time.Hour)
			}
			require.EqualValues(mg.t, reminderSteps, mg.g.row().Step)
			mg.move(0, http.MethodPost, mg.tablePath("/reminder-restart"), nil)
		},
	} {
		t.Run(name, func(t *testing.T) {
			mg := followSeat(t, newPostsHarness(t, 2), 0)
			mg.tick(-240 * time.Hour)
			since := mg.g.row().FirstWaitingAt

			act(mg)
			mg.tick(30 * time.Minute)

			row := mg.g.row()
			assert.Equal(t, since, row.FirstWaitingAt)
			assert.True(t, row.LadderStartedAt.Valid, "started again")
		})
	}
}

// Any move of theirs restarts it, one that leaves the table waiting on the same
// thing included.
func TestMovedWait_AMoveThatLeavesThemOwing(t *testing.T) {
	mg := followSeat(t, newPostsHarness(t, 2), 0)
	mg.climb()

	mg.rename(0)
	mg.tick(30 * time.Minute)

	mg.assertFresh(30 * time.Minute)
}

// Their move ends a mute, which dates the ladder from that same move: the row
// is still older than the move. One move, so that no later one hides it.
func TestMovedWait_AMutedPlayersMove(t *testing.T) {
	mg := followSeat(t, newPostsHarness(t, 2), 0)
	mg.climb()
	muteSeat(t, mg.q, mg.pid(0), mg.now.Add(72*time.Hour))

	mg.rename(0)
	mg.tick(30 * time.Minute)

	mg.assertFresh(30 * time.Minute)
}

// A check that fails part-way still knows who moved at the next one.
func TestMovedWait_AFailedCheckLosesNothing(t *testing.T) {
	for _, statement := range []string{"DeleteMovedPendingNotifications", "GetGameByID"} {
		t.Run(statement, func(t *testing.T) {
			mg := followSeat(t, newPostsHarness(t, 2), 0)
			mg.climb()
			mg.turn(0)
			mg.turn(1)

			broken := &failingQuery{pool: mg.pool, name: statement}
			mg.tickWith(&db.Store{Pool: mg.pool, Q: dbgen.New(broken)}, 30*time.Minute)
			require.True(t, broken.ran, "%s never ran, so this tests nothing", statement)
			assert.Len(t, mg.g.sent.all(), 2, "nothing goes for the old wait")
			mg.tick(time.Hour)

			row := mg.g.row()
			assert.EqualValues(t, 0, row.Step)
			assert.False(t, row.FirstWaitingAt.Time.Before(mg.now), "the new wait's row")
		})
	}
}

// The server's last act: the memory goes with it, so the waits it ended are
// cleared then, several of one account's at once.
func TestClearMovedWaits_AsTheServerStops(t *testing.T) {
	ctx := context.Background()
	mg := followSeat(t, newPostsHarness(t, 2), 0)
	second, seat := mg.g.secondTable()
	mg.tick(-time.Hour)

	broken := &failingQuery{pool: mg.pool, name: "DeleteMovedPendingNotifications"}
	ClearMovedWaits(ctx, dbgen.New(broken), slog.Default(), mg.manager.Moves(), time.Now())
	assert.False(t, broken.ran, "nobody has moved, so nothing is sent to the database")

	mg.rename(0)
	peer := createTestPeer(t, mg.q, second.Game.ID, seat.ID, "Lord Elm", false)
	mg.move(0, http.MethodPut, "/api/assets/"+strconv.FormatInt(peer.ID, 10), map[string]any{"name": "Lord Oak"})
	ClearMovedWaits(ctx, mg.q, slog.Default(), mg.manager.Moves(), time.Now())

	assert.EqualValues(t, 2, mg.g.stats()["wait_ended_after_0"])
	rows := func() (n int) {
		require.NoError(t, mg.pool.QueryRow(ctx,
			`SELECT count(*) FROM pending_notifications pn JOIN players p ON p.id = pn.player_id
			 WHERE p.account_id = $1`, mg.g.waitee.AccountID).Scan(&n))
		return n
	}
	assert.Zero(t, rows())

	// The new server's rows are newer than the old one's moves, and stay.
	mg.tick(30 * time.Minute)
	ClearMovedWaits(ctx, mg.q, slog.Default(), mg.manager.Moves(), time.Now())
	assert.Equal(t, 2, rows())
}
