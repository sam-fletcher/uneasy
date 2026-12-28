//go:build integration

package handler

// reminder_ladder_integration_test.go — the notification tick driven with
// explicit slot times against real rows: when pushes go, what quiet hours hold,
// the usual hour, the move stamp, and migration 080's placing of parked waits.
// The schedule itself is in reminder_ladder_test.go.

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
)

// ladderGame is a two-player table waiting on players[0], who has one device.
type ladderGame struct {
	t      *testing.T
	pool   *pgxpool.Pool
	q      *dbgen.Queries
	store  *db.Store
	tg     testGame
	waitee dbgen.Player
	sent   *pushCapture
	london *time.Location
	// used is what the hub would remember of the players' pages.
	used fakeUse
}

func newLadderGame(t *testing.T) *ladderGame {
	t.Helper()
	return newLadderGameOf(t, 2)
}

// newLadderGameOf is newLadderGame at a table of n players.
func newLadderGameOf(t *testing.T, n int) *ladderGame {
	t.Helper()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, n)
	g := &ladderGame{
		t: t, pool: pool, q: q, store: db.NewStore(pool), tg: tg,
		sent: capturePushes(t), london: zoneNamed(t, "Europe/London"), used: fakeUse{},
	}
	g.watch(tg.Players[0])
	return g
}

// watch makes player the one whose pushes are followed, with one device.
func (g *ladderGame) watch(player dbgen.Player) {
	g.t.Helper()
	g.waitee = player
	subscribeDevice(g.t, g.q, player.AccountID, "https://push.test/ladder")
	g.setZone(player.AccountID, "Europe/London")
}

func (g *ladderGame) exec(sql string, args ...any) {
	g.t.Helper()
	_, err := g.pool.Exec(context.Background(), sql, args...)
	require.NoError(g.t, err)
}

func (g *ladderGame) setZone(accountID int64, zone string) {
	g.exec(`UPDATE accounts SET time_zone = $2 WHERE id = $1`, accountID, zone)
}

// movedAt stamps the waitee's last move, whose time of day is their usual hour.
func (g *ladderGame) movedAt(local string) {
	g.exec(`UPDATE accounts SET last_moved_at = $2 WHERE id = $1`, g.waitee.AccountID, g.at(local))
}

// at is a London time, "13 10:15" being Monday 13 December 2027.
func (g *ladderGame) at(dayAndTime string) time.Time {
	return localTime(g.t, g.london, "2027-12-"+dayAndTime)
}

func (g *ladderGame) tick(slot time.Time) {
	RunNotificationTick(context.Background(), g.store, slog.Default(), g.used, slot)
}

// walk runs every tick from `from` to `to` and returns when each push went.
func (g *ladderGame) walk(from, to string) []string {
	g.t.Helper()
	var pushes []string
	for slot := g.at(from); !slot.After(g.at(to)); slot = slot.Add(30 * time.Minute) {
		before := len(g.sent.all())
		g.tick(slot)
		for range len(g.sent.all()) - before {
			pushes = append(pushes, slot.In(g.london).Format("Mon 2 15:04"))
		}
	}
	return pushes
}

func (g *ladderGame) row() dbgen.PendingNotification {
	g.t.Helper()
	row, err := g.q.GetPendingNotification(context.Background(), g.waitee.ID)
	require.NoError(g.t, err)
	return row
}

func TestNotificationTick_AWaitWalksTheFiveReminders(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")

	pushes := g.walk("13 10:15", "22 10:15")

	assert.Equal(t,
		[]string{"Mon 13 11:15", "Mon 13 20:15", "Tue 14 21:15", "Thu 16 21:15", "Mon 20 21:15"},
		pushes)
	row := g.row()
	assert.EqualValues(t, reminderSteps, row.Step, "the row stays, so the retinue can say the last has gone")
	assert.True(t, g.at("20 21:15").Equal(row.LastSentAt.Time))
}

func TestNotificationTick_AStepInTheNightWaitsForTheMorning(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")

	assert.Equal(t, []string{"Mon 13 19:15"}, g.walk("13 18:15", "14 03:45"))
	before := g.row()

	// Reminder 2 falls due at 04:15.
	assert.Empty(t, g.walk("14 04:15", "14 07:45"), "nothing is pushed before 08:00")
	assert.Equal(t, before, g.row(), "a held wait is left exactly as it was")

	assert.Equal(t, []string{"Tue 14 08:15"}, g.walk("14 08:15", "14 09:45"))
}

// The server is down over reminders 3 and 4. It comes back to one push, not one
// per step half an hour apart, and both are spent.
func TestNotificationTick_StepsMissedWhileDownAreOnePush(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	require.Equal(t, []string{"Mon 13 11:15", "Mon 13 20:15"}, g.walk("13 10:15", "13 20:45"))

	pushes := g.walk("17 08:15", "17 09:45")

	assert.Equal(t, []string{"Fri 17 08:15"}, pushes)
	row := g.row()
	assert.EqualValues(t, 4, row.Step)
	assert.True(t, g.at("20 21:00").Equal(row.DueAt.Time), "day 7 is still to come")
}

func TestNotificationTick_UnknownZoneHoldsNothing(t *testing.T) {
	for name, set := range map[string]func(*ladderGame){
		"never reported": func(g *ladderGame) {
			g.exec(`UPDATE accounts SET time_zone = NULL WHERE id = $1`, g.waitee.AccountID)
		},
		"unreadable": func(g *ladderGame) { g.setZone(g.waitee.AccountID, "Not/AZone") },
	} {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			set(g)
			assert.Equal(t, []string{"Mon 13 03:15"}, g.walk("13 02:15", "13 03:45"))
		})
	}
}

// With no move ever seen, the usual hour is when the player last had a table on
// screen; with neither, the hour reminder 2 went.
func TestNotificationTick_UsualHourFallsBack(t *testing.T) {
	t.Run("to the last visit", func(t *testing.T) {
		g := newLadderGame(t)
		g.exec(`UPDATE players SET last_active_at = $2 WHERE id = $1`, g.waitee.ID, g.at("01 15:00"))

		assert.Equal(t,
			[]string{"Mon 13 11:15", "Mon 13 20:15", "Tue 14 15:15"},
			g.walk("13 10:15", "14 23:45"))
	})

	t.Run("then to reminder 2's time", func(t *testing.T) {
		g := newLadderGame(t)

		assert.Equal(t,
			[]string{"Mon 13 11:15", "Mon 13 20:15", "Tue 14 20:15", "Thu 16 20:15", "Mon 20 20:15"},
			g.walk("13 10:15", "20 23:45"))
	})
}

// A table ceasing to wait on someone is a sign of a move the tick sees.
func TestNotificationTick_StampsTheMoveWhenAWaitEnds(t *testing.T) {
	g := newLadderGame(t)
	ctx := context.Background()
	other := g.tg.Players[1]
	lastMoved := func(accountID int64) *time.Time {
		var at *time.Time
		require.NoError(t, g.pool.QueryRow(ctx,
			`SELECT last_moved_at FROM accounts WHERE id = $1`, accountID).Scan(&at))
		return at
	}

	g.tick(g.at("13 10:15"))
	g.tick(g.at("13 10:45"))
	assert.Nil(t, lastMoved(g.waitee.AccountID), "still waiting: no move yet")

	require.NoError(t, g.q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: g.tg.Game.ID, FocusPlayerID: &other.ID}))
	g.tick(g.at("13 11:15"))

	if got := lastMoved(g.waitee.AccountID); assert.NotNil(t, got) {
		assert.True(t, g.at("13 11:15").Equal(*got), "stamped with the tick's slot")
	}
	assert.Nil(t, lastMoved(other.AccountID), "the player now waited on has not moved")
}

// A reminder that comes due with no device to send to still counts, but there
// is no "Notified …" to report for it.
func TestNotificationTick_NoDeviceCountsButDatesNothing(t *testing.T) {
	g := newLadderGame(t)
	g.exec(`DELETE FROM push_subscriptions WHERE account_id = $1`, g.waitee.AccountID)

	g.walk("13 10:15", "13 11:15")

	row := g.row()
	assert.EqualValues(t, 1, row.Step)
	assert.False(t, row.LastSentAt.Valid)
}

func TestPingTick_HeldAnHourAndThroughTheNight(t *testing.T) {
	london := zoneNamed(t, "Europe/London")
	at := func(dayAndTime string) time.Time { return localTime(t, london, "2027-12-"+dayAndTime) }

	cases := []struct {
		name, written string
		held          []string
		sends         string
	}{
		{"by day", "13 14:00", []string{"13 14:15", "13 14:45"}, "13 15:15"},
		{"overnight", "13 22:30", []string{"13 23:15", "13 23:45", "14 03:15", "14 07:45"}, "14 08:15"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ps := newPingScene(t, 2)
			ctx := context.Background()
			sent := ps.pingTick(t, 1)
			_, err := ps.pool.Exec(ctx, `UPDATE accounts SET time_zone = 'Europe/London' WHERE id = $1`,
				ps.tg.Players[1].AccountID)
			require.NoError(t, err)
			_, out := ps.say(0, map[string]any{"body": tokP(ps.pid(1))})
			id := idOf(out)
			_, err = ps.pool.Exec(
				ctx,
				`UPDATE post_mentions SET created_at = $2 WHERE post_id = $1`,
				id,
				at(tc.written),
			)
			require.NoError(t, err)
			tick := func(slot time.Time) { sendDueNotifications(ctx, db.NewStore(ps.pool), slog.Default(), noUse, slot) }

			for _, slot := range tc.held {
				tick(at(slot))
				assert.Empty(t, sent.all(), "nothing at %s", slot)
				assert.False(t, ps.announced(t, id, ps.pid(1)), "held, not claimed, at %s", slot)
			}
			tick(at(tc.sends))

			assert.Len(t, sent.all(), 1)
			for _, r := range ps.mentionRows(id) {
				assert.True(t, at(tc.sends).Equal(r.AnnouncedAt.Time), "stamped with the slot")
			}
		})
	}
}

// Migration 080 on the two tables as they were, in a schema of its own so the
// shared test database is untouched: the switch comes from the cadence, and the
// waits already parked are placed so a deploy doesn't remind everyone at once.
func TestMigration080_BackfillsTheSwitchAndPlacesParkedWaits(t *testing.T) {
	pool := openTestDB(t)
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	run := func(sql string) {
		t.Helper()
		_, execErr := tx.Exec(ctx, sql)
		require.NoError(t, execErr)
	}
	file := func(name string) string {
		t.Helper()
		sql, readErr := os.ReadFile("../db/migrations/" + name)
		require.NoError(t, readErr)
		return string(sql)
	}

	run(`CREATE SCHEMA before_080;
		SET LOCAL search_path TO before_080;
		CREATE TABLE accounts (id BIGINT PRIMARY KEY, notify_cadence_hours SMALLINT);
		CREATE TABLE pending_notifications (
			player_id BIGINT PRIMARY KEY, first_waiting_at TIMESTAMPTZ NOT NULL, due_at TIMESTAMPTZ NOT NULL);
		INSERT INTO accounts VALUES (1, 24), (2, 1), (3, NULL);
		INSERT INTO pending_notifications VALUES
			(1, now() - interval '40 days',    now() - interval '10 days'),
			(2, now() - interval '8 days',     now() + interval '1 day'),
			(3, now() - interval '6 days',     now() - interval '1 minute'),
			(4, now() - interval '61 minutes', now() + interval '23 hours'),
			(5, now() - interval '20 minutes', now() + interval '23 hours')`)

	run(file("080_reminder_ladder.up.sql"))

	var on []bool
	require.NoError(t, tx.QueryRow(ctx, `SELECT array_agg(notifications_on ORDER BY id) FROM accounts`).Scan(&on))
	assert.Equal(t, []bool{true, true, false}, on, "any cadence is on; off was NULL")

	type placed struct {
		step int16
		// sentNow: counted as reminded at the migration's own moment.
		sentNow bool
		// dueFromNow and dueFromStart say which clock due_at is set from.
		dueFromNow, dueFromStart time.Duration
	}
	want := map[int64]placed{
		1: {step: 5},
		2: {step: 5},
		3: {step: 1, sentNow: true, dueFromNow: 9 * time.Hour},
		4: {step: 1, sentNow: true, dueFromNow: 9 * time.Hour},
		5: {step: 0, dueFromStart: time.Hour},
	}
	for id, w := range want {
		var step int16
		var started, due, now time.Time
		var sentAt *time.Time
		require.NoError(t, tx.QueryRow(
			ctx,
			`SELECT step, first_waiting_at, due_at, last_sent_at, now() FROM pending_notifications WHERE player_id = $1`,
			id,
		).Scan(&step, &started, &due, &sentAt, &now))
		assert.Equal(t, w.step, step, "player %d", id)
		if w.sentNow {
			if assert.NotNil(t, sentAt, "player %d", id) {
				assert.True(t, now.Equal(*sentAt), "player %d", id)
			}
		} else {
			assert.Nil(t, sentAt, "player %d", id)
		}
		if w.dueFromNow != 0 {
			assert.True(t, now.Add(w.dueFromNow).Equal(due), "player %d due %s", id, due)
		}
		if w.dueFromStart != 0 {
			assert.True(t, started.Add(w.dueFromStart).Equal(due), "player %d due %s", id, due)
		}
	}

	run(file("080_reminder_ladder.down.sql"))
	var left int
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.columns WHERE table_schema = 'before_080'`).Scan(&left))
	assert.Equal(t, 5, left, "down leaves the columns there were before")
}

// Someone turns notifications on because a table is waiting, so a reminder is due
// as their device is saved, and the push service may not know it yet. It waits
// for the next tick outside quiet hours, and no step of the ladder is used up. A
// ping is claimed before the send and never comes round again, so it goes at
// once.
func TestNotificationTick_ADeviceJustSaved(t *testing.T) {
	for name, tc := range map[string]struct {
		savedAgo []string // the account's devices
		ping     bool
		sends    int
	}{
		"saved 50 seconds ago":                 {savedAgo: []string{"50 seconds"}},
		"saved 70 seconds ago":                 {savedAgo: []string{"70 seconds"}, sends: 1},
		"a new one beside an old one":          {savedAgo: []string{"50 seconds", "1 day"}, sends: 2},
		"saved 50 seconds ago, a ping to send": {savedAgo: []string{"50 seconds"}, ping: true, sends: 1},
	} {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			ctx := context.Background()
			// Real time, since a device's age is real. No zone, so no quiet hours.
			now := time.Now()
			require.NoError(t, reconcileWaitees(ctx, g.q, g.tg.Game.ID, now.Add(-2*time.Hour)))
			g.exec(`UPDATE accounts SET time_zone = NULL WHERE id = $1`, g.waitee.AccountID)
			g.exec(`DELETE FROM push_subscriptions WHERE account_id = $1`, g.waitee.AccountID)
			for i, ago := range tc.savedAgo {
				endpoint := fmt.Sprintf("https://push.test/new/%d/%d", g.waitee.ID, i)
				subscribeDevice(t, g.q, g.waitee.AccountID, endpoint)
				g.exec(`UPDATE push_subscriptions SET created_at = now() - $2::text::interval WHERE endpoint = $1`,
					endpoint, ago)
			}

			if tc.ping {
				pings := []*pingGroup{{playerID: g.waitee.ID, gameID: g.tg.Game.ID, authors: []string{"otto"}}}
				sendAccount(ctx, g.store, slog.Default(), g.used, g.accounts(now)[0], pings, now)
			} else {
				g.tick(now)
			}

			assert.Len(t, g.sent.all(), tc.sends)
			row, err := g.q.GetPendingNotification(ctx, g.waitee.ID)
			require.NoError(t, err)
			assert.Equal(t, min(tc.sends, 1), int(row.Step), "a step is used only by a push that goes")
		})
	}
}
