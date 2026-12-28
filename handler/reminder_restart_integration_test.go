//go:build integration

package handler

// reminder_restart_integration_test.go — "Restart reminders" (owner,
// 2026-12-25: DECISIONS "Quieter reminders"; handler/reminder_restart.go): what
// a tap starts again, what it must leave alone, and the ladder that follows.

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
)

// endWait gives player a wait that has had its last reminder, and nothing since.
func (g *ladderGame) endWait(playerID, gameID int64, from time.Time) {
	g.t.Helper()
	g.exec(`INSERT INTO pending_notifications (player_id, game_id, first_waiting_at, due_at, step, last_sent_at)
		VALUES ($1, $2, $3, $4, $5, $4)`,
		playerID, gameID, from, from.Add(7*24*time.Hour), reminderSteps)
}

// tapRestart sends "Restart reminders" as player through the served route, and
// returns the status and the muted_until it answers.
func (g *ladderGame) tapRestart(player int) (int, *time.Time) {
	g.t.Helper()
	token, err := db.NewCookieToken()
	require.NoError(g.t, err)
	g.exec(`INSERT INTO sessions (token, account_id) VALUES ($1, $2)`, token, g.tg.Players[player].AccountID)
	req := httptest.NewRequest(http.MethodPost, tablePath(g.tg.Game.ID, "reminder-restart"), nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: token})
	rec := httptest.NewRecorder()
	mountedRouter(g.store, hub.NewManager()).ServeHTTP(rec, req)
	var got struct {
		MutedUntil *time.Time `json:"muted_until"`
	}
	if rec.Code == http.StatusOK {
		require.NoError(g.t, json.Unmarshal(rec.Body.Bytes(), &got))
	}
	return rec.Code, got.MutedUntil
}

// exhausted is what the Profile's list is told of player's wait.
func (g *ladderGame) exhausted(player int) bool {
	g.t.Helper()
	rows, err := g.q.ListReminderStateByAccount(context.Background(), dbgen.ListReminderStateByAccountParams{
		AccountID: g.tg.Players[player].AccountID, Steps: reminderSteps,
	})
	require.NoError(g.t, err)
	require.Len(g.t, rows, 1)
	return rows[0].Exhausted
}

// An ended wait starts again from the first, an hour from the tap; only the
// tapping seat's, and only once however often it is tapped.
func TestRestartReminders_AnEndedWaitStartsAgain(t *testing.T) {
	g := newLadderGame(t)
	since := time.Now().Add(-9 * 24 * time.Hour).Truncate(time.Second)
	g.endWait(g.waitee.ID, g.tg.Game.ID, since)
	g.endWait(g.tg.Players[1].ID, g.tg.Game.ID, since)
	other := g.rowOf(g.tg.Players[1].ID)
	require.True(t, g.exhausted(0))

	before := time.Now()
	code, muted := g.tapRestart(0)

	require.Equal(t, http.StatusOK, code)
	assert.Nil(t, muted)
	row := g.row()
	assert.EqualValues(t, 0, row.Step)
	assert.WithinRange(t, row.LadderStartedAt.Time, before.Add(-time.Second), time.Now().Add(time.Second))
	assert.Equal(t, firstReminderDelay, row.DueAt.Time.Sub(row.LadderStartedAt.Time))
	assert.True(t, since.Equal(row.FirstWaitingAt.Time), "how long the table has waited is unchanged")
	assert.False(t, g.exhausted(0))
	assert.Equal(t, other, g.rowOf(g.tg.Players[1].ID), "the other seat's wait is its own to restart")

	code, _ = g.tapRestart(0)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, row, g.row(), "a second tap, or a second device, restarts nothing")
}

// A page left open shows the line after things have moved on. Its tap succeeds,
// changes nothing, and answers any mute that is on.
func TestRestartReminders_LeavesAWaitThatHasNotEnded(t *testing.T) {
	week := 7 * 24 * time.Hour
	cases := map[string]struct {
		arrange func(g *ladderGame)
		muted   bool
	}{
		// The player has moved and been waited on again since the page loaded.
		"a new wait part-way up its ladder": {arrange: func(g *ladderGame) {
			g.exec(`UPDATE pending_notifications SET step = 2 WHERE player_id = $1`, g.waitee.ID)
		}},
		// Muted on another device after the fifth reminder.
		"a running mute": {muted: true, arrange: func(g *ladderGame) {
			muteSeat(g.t, g.q, g.waitee.ID, time.Now().Add(week))
		}},
		// The check has yet to claim it, and will say the reminders are back.
		"a mute that has run out": {arrange: func(g *ladderGame) {
			muteSeat(g.t, g.q, g.waitee.ID, time.Now().Add(-time.Minute))
		}},
		// It answers the table's own mute, and there is none.
		"a running mute on every table": {arrange: func(g *ladderGame) {
			muteAll(g.t, g.q, g.tg.Players[0].AccountID, time.Now().Add(week))
		}},
		"a mute on every table that has run out": {arrange: func(g *ladderGame) {
			muteAll(g.t, g.q, g.tg.Players[0].AccountID, time.Now().Add(-time.Minute))
		}},
		// Of the two the later counts: here one ran out before the wait began, and
		// the other since.
		"the table's ran out before the wait, every table's since": {arrange: func(g *ladderGame) {
			muteSeat(g.t, g.q, g.waitee.ID, time.Now().Add(-10*24*time.Hour))
			muteAll(g.t, g.q, g.tg.Players[0].AccountID, time.Now().Add(-time.Minute))
		}},
		"every table's ran out before the wait, the table's since": {arrange: func(g *ladderGame) {
			muteAll(g.t, g.q, g.tg.Players[0].AccountID, time.Now().Add(-10*24*time.Hour))
			muteSeat(g.t, g.q, g.waitee.ID, time.Now().Add(-time.Minute))
		}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			g.endWait(g.waitee.ID, g.tg.Game.ID, time.Now().Add(-9*24*time.Hour))
			tc.arrange(g)
			row, mute := g.row(), mutedUntil(t, g.q, g.waitee.ID)
			assert.False(t, g.exhausted(0), "the Profile is not told the reminders have ended")

			code, answered := g.tapRestart(0)

			require.Equal(t, http.StatusOK, code)
			assert.Equal(t, row, g.row())
			assert.Equal(t, mute, mutedUntil(t, g.q, g.waitee.ID), "and it is not a move: the mute stands")
			if tc.muted {
				require.NotNil(t, answered)
				assert.True(t, mute.Equal(*answered))
			} else {
				assert.Nil(t, answered)
			}
		})
	}

	t.Run("no wait at all", func(t *testing.T) {
		g := newLadderGame(t)
		code, muted := g.tapRestart(0)
		require.Equal(t, http.StatusOK, code)
		assert.Nil(t, muted)
		_, err := g.q.GetPendingNotification(context.Background(), g.waitee.ID)
		assert.Error(t, err, "it makes no wait")
	})
}

// The restart takes the seat before the wait, as the check and Unmute do, so
// none of them can deadlock another; and it judges the mute it finds once it has
// the seat, one set while the tap was in flight included.
func TestRestartReminders_TakesTheSeatFirst(t *testing.T) {
	g := newLadderGame(t)
	ctx := context.Background()
	g.endWait(g.waitee.ID, g.tg.Game.ID, time.Now().Add(-9*24*time.Hour))
	row := g.row()

	tx, err := g.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = tx.Exec(ctx, `SELECT 1 FROM players WHERE id = $1 FOR NO KEY UPDATE`, g.waitee.ID)
	require.NoError(t, err)

	type answer struct {
		muted bool
		err   error
	}
	done := make(chan answer, 1)
	go func() {
		muted, err := restartEndedReminders(ctx, g.q, g.waitee.ID, time.Now())
		done <- answer{muted.Valid, err}
	}()
	require.Eventually(t, func() bool {
		var waiting int
		err := g.pool.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting)
		return err == nil && waiting > 0
	}, 10*time.Second, 10*time.Millisecond, "the restart waits for the seat")

	_, err = tx.Exec(ctx, `SELECT 1 FROM pending_notifications WHERE player_id = $1 FOR UPDATE NOWAIT`, g.waitee.ID)
	require.NoError(t, err, "it holds no wait while it waits for the seat")
	_, err = tx.Exec(ctx, `UPDATE players SET muted_until = now() + interval '3 days' WHERE id = $1`, g.waitee.ID)
	require.NoError(t, err)
	require.NoError(t, tx.Commit(ctx))

	got := <-done
	require.NoError(t, got.err)
	assert.True(t, got.muted, "it answers the mute it found")
	assert.Equal(t, row, g.row(), "and leaves the wait it is keeping")
}

// The check can be part-way through a push when the tap lands. An ended wait is
// listed in that push but never claimed, so the restart stands.
func TestRestartReminders_LandingWhileTheCheckIsSending(t *testing.T) {
	for _, when := range []string{"between the list and the claim", "during the send"} {
		t.Run(when, func(t *testing.T) {
			g := newLadderGame(t)
			g.tick(g.at("13 10:15"))
			// A second table whose wait has ended, listed with the one that is due.
			tg, seat := g.secondTable()
			g.focus(tg, seat)
			g.endWait(seat.ID, tg.Game.ID, g.at("04 10:15"))
			slot := g.at("13 11:15")
			tapped := g.at("13 11:10")
			restart := func() {
				_, err := restartEndedReminders(context.Background(), g.q, seat.ID, tapped)
				require.NoError(t, err)
			}

			used := TableUse(noUse)
			if when == "during the send" {
				captured := sendPushFunc
				sendPushFunc = func(ctx context.Context, endpoint, p256dh, auth string, payload []byte) (bool, error) {
					restart()
					return captured(ctx, endpoint, p256dh, auth, payload)
				}
				t.Cleanup(func() { sendPushFunc = captured })
			} else {
				// The check asks who has used their table after listing the waits and
				// before claiming them.
				used = useHook(restart)
			}
			RunNotificationTick(context.Background(), g.store, slog.Default(), used, slot)

			require.Len(t, g.sent.all(), 1, "the due table's push went")
			row := g.rowOf(seat.ID)
			assert.EqualValues(t, 0, row.Step)
			assert.True(t, tapped.Equal(row.LadderStartedAt.Time))
			assert.True(t, tapped.Add(firstReminderDelay).Equal(row.DueAt.Time))
		})
	}
}

// useHook is a TableUse that runs itself when asked, and remembers no use.
type useHook func()

func (useHook) Moves() map[int64]time.Time { return nil }
func (useHook) Uses() map[int64]time.Time  { return nil }

func (f useHook) LastUsed(int64) time.Time {
	f()
	return time.Time{}
}

// The ladder that follows a restart: the first an hour on, held through the
// night; the day-numbered ones counted from the restart; the ordinary titles,
// never a scene's opening words or "back on"; and how long the table has waited.
func TestRestartReminders_TheLadderThatFollows(t *testing.T) {
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	require.Len(t, g.walk("13 10:15", "20 23:45"), reminderSteps)
	require.Equal(t, sceneTitle, g.sent.all()[0].payload.Title, "the wait began with the scene")

	_, err := restartEndedReminders(context.Background(), g.q, ps.pid(1), g.at("23 22:30"))
	require.NoError(t, err)
	pushes := g.walk("23 22:45", "31 23:45")

	assert.Equal(t,
		[]string{"Fri 24 08:15", "Fri 24 17:15", "Sat 25 21:15", "Sun 26 21:15", "Thu 30 21:15"},
		pushes)
	after := g.sent.all()[reminderSteps:]
	assert.Equal(t,
		[]string{pushTitle, stillPushTitle, stillPushTitle, stillPushTitle, lastPushTitle},
		pushTitles(after))
	assert.Equal(t, "Waiting on you for 10 days in "+ps.tg.Players[0].DisplayName+
		"'s scene at the table with "+ps.tg.Players[0].DisplayName, after[0].payload.Body)
}
