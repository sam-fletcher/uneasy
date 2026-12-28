//go:build integration

package handler

// push_one_per_table_integration_test.go — one table's news is one push (owner,
// 2026-12-27: DECISIONS, Notifications): a due ping brings its first reminder, a
// reminder or a ping brings the younger pings, and another table brings neither.
// The harness is reminder_ladder_integration_test.go's; "13 10:15" is Monday 13
// December 2027, London.

import (
	"context"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// ping has from, at table tg, write a line that pings to at written.
func (g *ladderGame) ping(tg testGame, from, to dbgen.Player, written time.Time) int64 {
	g.t.Helper()
	ctx := context.Background()
	post, err := g.q.CreatePlayerMessage(ctx, dbgen.CreatePlayerMessageParams{
		GameID: tg.Game.ID, AuthorID: &from.ID, Body: "psst",
	})
	require.NoError(g.t, err)
	_, err = g.q.InsertPostMentions(ctx, dbgen.InsertPostMentionsParams{PostID: post.ID, PlayerIds: []int64{to.ID}})
	require.NoError(g.t, err)
	g.exec(`UPDATE post_mentions SET created_at = $2 WHERE post_id = $1`, post.ID, written)
	return post.ID
}

// announced is when the post's ping was stamped, or the zero time.
func (g *ladderGame) announced(postID int64) time.Time {
	g.t.Helper()
	rows, err := g.q.ListPostMentions(context.Background(), postID)
	require.NoError(g.t, err)
	require.Len(g.t, rows, 1)
	return rows[0].AnnouncedAt.Time
}

func (g *ladderGame) assertAnnounced(slot string, postIDs ...int64) {
	g.t.Helper()
	for _, id := range postIDs {
		assert.True(g.t, g.at(slot).Equal(g.announced(id)), "post %d stamped at %s", id, slot)
	}
}

func (g *ladderGame) assertUnannounced(postIDs ...int64) {
	g.t.Helper()
	for _, id := range postIDs {
		assert.Zero(g.t, g.announced(id), "post %d not stamped", id)
	}
}

func TestOnePush_PingsEitherSideOfACheck(t *testing.T) {
	g := newLadderGameOf(t, 3)
	otto, wren := g.tg.Players[1], g.tg.Players[2]
	g.focus(g.tg, otto) // the game doesn't wait on the pinged player
	first := g.ping(g.tg, otto, g.waitee, g.at("13 10:05"))
	second := g.ping(g.tg, wren, g.waitee, g.at("13 10:35")) // 40 minutes old at 11:15

	pushes := g.walk("13 10:15", "13 12:15")

	assert.Equal(t, []string{"Mon 13 11:15"}, pushes)
	assert.Equal(t,
		otto.DisplayName+" and "+wren.DisplayName+" mentioned you at the table with "+
			otto.DisplayName+" and "+wren.DisplayName,
		g.sent.all()[0].payload.Body)
	g.assertAnnounced("13 11:15", first, second)
}

func TestOnePush_ADuePingBringsTheFirstReminder(t *testing.T) {
	// The check that first sees the wait: one before the ping is due, and that one.
	for _, firstCheck := range []string{"13 10:45", "13 11:15"} {
		t.Run(firstCheck, func(t *testing.T) {
			g := newLadderGame(t)
			otto := g.tg.Players[1]
			post := g.ping(g.tg, otto, g.waitee, g.at("13 10:05"))

			pushes := g.walk(firstCheck, "13 12:45")

			assert.Equal(t, []string{"Mon 13 11:15"}, pushes, "nothing more at 11:45, when its hour was up")
			assert.Equal(t, pushTitle, g.sent.all()[0].payload.Title)
			assert.Equal(t,
				"Waiting on you for under an hour at the table with "+otto.DisplayName+
					" · "+otto.DisplayName+" mentioned you",
				g.sent.all()[0].payload.Body)
			g.assertAnnounced("13 11:15", post)
			row := g.row()
			assert.EqualValues(t, 1, row.Step, "it is the first reminder")
			assert.True(t, g.at("13 11:15").Equal(row.LastSentAt.Time))
			assert.True(t, g.at("13 20:15").Equal(row.DueAt.Time), "the second is nine hours from this push")
		})
	}
}

func TestOnePush_AReminderBringsAYoungPing(t *testing.T) {
	g := newLadderGame(t)
	otto := g.tg.Players[1]
	g.tick(g.at("13 10:15"))
	post := g.ping(g.tg, otto, g.waitee, g.at("13 10:50"))

	pushes := g.walk("13 11:15", "13 12:45")

	assert.Equal(t, []string{"Mon 13 11:15"}, pushes, "nothing more when the ping's hour is up")
	assert.Equal(t,
		"Waiting on you for an hour at the table with "+otto.DisplayName+" · "+otto.DisplayName+" mentioned you",
		g.sent.all()[0].payload.Body)
	g.assertAnnounced("13 11:15", post)
}

// A ping gets through a mute and the muted wait's reminder doesn't, so the
// seat's pings go together and the reminder stays.
func TestOnePush_AMutedTableSendsItsPingsAndNoReminder(t *testing.T) {
	g := newLadderGame(t)
	otto := g.tg.Players[1]
	g.tick(g.at("13 10:45"))
	muteSeat(t, g.q, g.waitee.ID, g.at("20 10:15"))
	due := g.ping(g.tg, otto, g.waitee, g.at("13 10:05"))
	young := g.ping(g.tg, otto, g.waitee, g.at("13 11:00"))

	pushes := g.walk("13 11:15", "13 12:45")

	assert.Equal(t, []string{"Mon 13 11:15"}, pushes)
	assert.Equal(t, mentionTitle, g.sent.all()[0].payload.Title)
	g.assertAnnounced("13 11:15", due, young)
	assert.EqualValues(t, 0, g.row().Step)
}

// A ping over 7 days old is stamped and never sent, so it brings nothing: the
// first reminder keeps its hour, and takes the young ping with it then.
func TestOnePush_AStalePingBringsNothing(t *testing.T) {
	g := newLadderGame(t)
	otto := g.tg.Players[1]
	g.tick(g.at("13 10:45"))
	stale := g.ping(g.tg, otto, g.waitee, g.at("06 09:00"))
	young := g.ping(g.tg, otto, g.waitee, g.at("13 11:00"))

	g.tick(g.at("13 11:15"))

	assert.Empty(t, g.sent.all())
	g.assertAnnounced("13 11:15", stale)
	g.assertUnannounced(young)
	assert.EqualValues(t, 0, g.row().Step)
	assert.Equal(t, []string{"Mon 13 11:45"}, g.walk("13 11:45", "13 12:45"))
	g.assertAnnounced("13 11:45", young)
}

// Between tables nothing changes: a push about one brings no first reminder of
// another, and a table it only lists brings no young ping.
func TestOnePush_AnotherTableBringsNothing(t *testing.T) {
	// b is how table B stands when A's first reminder goes at 11:15.
	cases := map[string]struct {
		b string
		// step is B's step, unmoved by A's push.
		step int16
	}{
		"its first reminder is not due": {b: `step = 0`, step: 0},
		"its later reminder is far off": {b: `step = 2, due_at = '2027-12-14 09:15Z'`, step: 2},
		"past its last reminder":        {b: `step = 5`, step: 5},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			b, bSeat := g.secondTable()
			g.focus(b, b.Players[1])
			g.tick(g.at("13 10:15"))
			g.focus(b, bSeat)
			g.tick(g.at("13 10:45"))
			g.exec(`UPDATE pending_notifications SET `+tc.b+` WHERE player_id = $1`, bSeat.ID)
			young := g.ping(b, b.Players[1], bSeat, g.at("13 11:00"))

			g.tick(g.at("13 11:15"))

			require.Len(t, g.sent.all(), 1)
			assert.Contains(t, g.sent.all()[0].payload.Title, "at 2 tables", "B is listed")
			g.assertUnannounced(young)
			assert.Equal(t, tc.step, g.rowOf(bSeat.ID).Step)
		})
	}
	// The other way about: B's due ping goes, and A keeps its first reminder's hour.
	t.Run("its ping is due", func(t *testing.T) {
		g := newLadderGame(t)
		b, bSeat := g.secondTable()
		g.focus(b, b.Players[1])
		g.tick(g.at("13 10:45"))
		g.ping(b, b.Players[1], bSeat, g.at("13 10:05"))

		g.tick(g.at("13 11:15"))

		require.Len(t, g.sent.all(), 1)
		assert.Equal(t, mentionTitle, g.sent.all()[0].payload.Title)
		assert.EqualValues(t, 0, g.row().Step)
	})
}

// A later reminder that rides along is that table's reminder, so its young ping
// goes too.
func TestOnePush_ARideAlongBringsItsYoungPing(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	g.exec(`UPDATE pending_notifications SET step = 2, due_at = $2 WHERE player_id = $1`,
		bSeat.ID, g.at("13 13:15"))
	young := g.ping(b, b.Players[1], bSeat, g.at("13 11:00"))

	g.tick(g.at("13 11:15"))

	require.Len(t, g.sent.all(), 1)
	assert.Contains(t, g.sent.all()[0].payload.Body, b.Players[1].DisplayName+" mentioned you")
	g.assertAnnounced("13 11:15", young)
	assert.EqualValues(t, 3, g.rowOf(bSeat.ID).Step)
}

// Only an unread ping is carried: one read since is neither pushed nor stamped.
func TestOnePush_AReadPingIsNotCarried(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	read := g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 10:50"))
	g.exec(`UPDATE players SET last_read_post_id = $2 WHERE id = $1`, g.waitee.ID, read)

	g.tick(g.at("13 11:15"))

	require.Len(t, g.sent.all(), 1, "the reminder still goes")
	assert.NotContains(t, g.sent.all()[0].payload.Body, "mentioned you")
	g.assertUnannounced(read)
}

// A table used in the last hour gets nothing, though another table's push names
// it: its own reminder is due and skipped, and its young ping stays.
func TestOnePush_AUsedTableBringsNoPingIntoAnothersPush(t *testing.T) {
	g := newLadderGame(t)
	b, bSeat := g.secondTable()
	g.tick(g.at("13 10:15"))
	young := g.ping(b, b.Players[1], bSeat, g.at("13 11:00"))
	g.used[bSeat.ID] = g.at("13 10:50")

	g.tick(g.at("13 11:15"))

	require.Len(t, g.sent.all(), 1)
	assert.NotContains(t, g.sent.all()[0].payload.Body, "mentioned you")
	g.assertUnannounced(young)
}

// With no push, the young ping is left to go at its own hour.
func TestOnePush_NoPushStampsNoYoungPing(t *testing.T) {
	// Each runs the check at 11:15, when the first reminder is due, its own way.
	cases := map[string]func(g *ladderGame){
		"the table is in use": func(g *ladderGame) {
			g.used[g.waitee.ID] = g.at("13 10:55")
			g.tick(g.at("13 11:15"))
		},
		"no device": func(g *ladderGame) {
			g.exec(`DELETE FROM push_subscriptions WHERE account_id = $1`, g.waitee.AccountID)
			g.tick(g.at("13 11:15"))
		},
		"only a device just saved": func(g *ladderGame) {
			g.exec(`UPDATE push_subscriptions SET created_at = $2 WHERE account_id = $1`,
				g.waitee.AccountID, g.at("13 11:15"))
			g.tick(g.at("13 11:15"))
		},
		"quiet hours": func(g *ladderGame) {
			g.setZone(g.waitee.AccountID, "Pacific/Auckland") // 00:15 there
			g.tick(g.at("13 11:15"))
		},
		"the wait was re-made after it was read": func(g *ladderGame) {
			slot := g.at("13 11:15")
			account := g.accounts(slot)[0]
			g.exec(`UPDATE pending_notifications SET first_waiting_at = $2 WHERE player_id = $1`, g.waitee.ID, slot)
			sendAccount(context.Background(), g.store, slog.Default(), noUse, account, nil, slot)
		},
	}
	for name, run := range cases {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			g.tick(g.at("13 10:15"))
			young := g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 10:50"))

			run(g)

			assert.Empty(t, g.sent.all())
			g.assertUnannounced(young)
		})
	}
}

// Checks that overlap send one push between them, and stamp each ping.
func TestOnePush_ChecksAtOnce(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	young := g.ping(g.tg, g.tg.Players[1], g.waitee, g.at("13 10:50"))
	slot := g.at("13 11:15")

	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() { sendDueNotifications(context.Background(), g.store, slog.Default(), noUse, slot) })
	}
	wg.Wait()

	require.Len(t, g.sent.all(), 1)
	assert.Contains(t, g.sent.all()[0].payload.Body, "mentioned you")
	g.assertAnnounced("13 11:15", young)
}
