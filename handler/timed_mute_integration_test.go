//go:build integration

package handler

// timed_mute_integration_test.go — a mute that ends by itself (owner,
// 2026-12-25: DECISIONS "Quieter reminders"): the reminders starting again when
// it runs out, the races with a check that is mid-send, and a move ending it.
// The mute itself is on the seat (handler/mute.go).

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
)

// muteSeat mutes a seat until until, as the bell's sheet does.
func muteSeat(t *testing.T, q *dbgen.Queries, playerID int64, until time.Time) {
	t.Helper()
	_, err := q.SetSeatMute(context.Background(), dbgen.SetSeatMuteParams{
		PlayerID: playerID, MutedUntil: slotTime(until),
	})
	require.NoError(t, err)
}

// mutedUntil is a seat's mute, nil for none.
func mutedUntil(t *testing.T, q *dbgen.Queries, playerID int64) *time.Time {
	t.Helper()
	p, err := q.GetPlayerByID(context.Background(), playerID)
	require.NoError(t, err)
	return timePtr(p.MutedUntil)
}

// unmute ends a seat's mute as Unmute and a move do, at now.
func unmute(t *testing.T, q *dbgen.Queries, playerID int64, now time.Time) {
	t.Helper()
	p, err := q.GetPlayerByID(context.Background(), playerID)
	require.NoError(t, err)
	require.NoError(t, endSeatMute(context.Background(), q, playerID, p.MutedUntil, now))
}

func pushTitles(sent []sentPush) []string {
	out := make([]string, len(sent))
	for i, s := range sent {
		out[i] = s.payload.Title
	}
	return out
}

// Muted before the check has ever seen the wait, when the wait has no row: the
// seat is what's muted, so nothing is sent, and the reminders start when it ends.
func TestTimedMute_SetBeforeTheCheckHasSeenTheWait(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	muteSeat(t, g.q, g.waitee.ID, g.at("15 12:00"))

	assert.Empty(t, g.walk("13 10:15", "15 11:45"), "nothing while muted")

	require.Equal(t, []string{"Wed 15 12:15"}, g.walk("15 12:15", "15 12:15"), "the first check after it ran out")
	got := g.sent.all()[0].payload
	assert.Equal(t, backOnTitle, got.Title)
	assert.Equal(t, "Waiting on you for 2 days at the table with "+g.tg.Players[1].DisplayName, got.Body,
		"the ordinary body: how long the table has waited")
	assert.Nil(t, mutedUntil(t, g.q, g.waitee.ID), "claiming it cleared the mute")
	row := g.row()
	assert.EqualValues(t, 1, row.Step)
	assert.True(t, g.at("15 12:15").Equal(row.LadderStartedAt.Time))
	assert.True(t, g.at("13 10:15").Equal(row.FirstWaitingAt.Time), "how long the table has waited is unchanged")
}

// Set after the fifth reminder: the wait had stopped for good, and five more
// follow, the day-numbered ones counted from when it started again.
func TestTimedMute_AfterTheLastReminderSendsFiveMore(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	require.Len(t, g.walk("13 10:15", "20 23:45"), reminderSteps)
	muteSeat(t, g.q, g.waitee.ID, g.at("23 12:00"))

	pushes := g.walk("21 10:15", "31 23:45")

	assert.Equal(t,
		[]string{"Thu 23 12:15", "Thu 23 21:15", "Fri 24 21:15", "Sun 26 21:15", "Thu 30 21:15"},
		pushes)
	assert.Equal(t,
		[]string{backOnTitle, stillPushTitle, stillPushTitle, stillPushTitle, lastPushTitle},
		pushTitles(g.sent.all()[reminderSteps:]))
	assert.EqualValues(t, reminderSteps, g.row().Step, "and then nothing more")
}

func TestTimedMute_RunningOutAtNightWaitsForTheMorning(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	muteSeat(t, g.q, g.waitee.ID, g.at("15 23:30"))

	assert.Empty(t, g.walk("13 10:15", "16 07:45"))
	assert.NotNil(t, mutedUntil(t, g.q, g.waitee.ID), "held: the wait is left as it was")

	require.Equal(t, []string{"Thu 16 08:15"}, g.walk("16 08:15", "16 08:15"))
	assert.Equal(t, backOnTitle, g.sent.all()[0].payload.Title)
}

// A reminder skipped because the table was in use uses the new start up: the next
// one says nothing about a mute.
func TestTimedMute_ASkippedReminderSaysNothingLater(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	muteSeat(t, g.q, g.waitee.ID, g.at("15 12:00"))
	require.Empty(t, g.walk("13 10:15", "15 11:45"))
	g.used[g.waitee.ID] = g.at("15 12:10")

	assert.Empty(t, g.walk("15 12:15", "15 12:15"), "skipped")
	assert.Nil(t, mutedUntil(t, g.q, g.waitee.ID))
	assert.EqualValues(t, 1, g.row().Step, "it counts as sent")

	require.NotEmpty(t, g.walk("15 12:45", "16 23:45"))
	assert.Equal(t, stillPushTitle, g.sent.all()[0].payload.Title)
}

// The player moves after the mute ran out and before the morning push: the move
// still ends it, so no push says their reminders are back.
func TestTimedMute_AMoveAfterItRanOutIsNotToldItsReminderIsBack(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	muteSeat(t, g.q, g.waitee.ID, g.at("15 23:30"))
	require.Empty(t, g.walk("13 10:15", "15 23:45"))

	unmute(t, g.q, g.waitee.ID, g.at("16 00:10"))

	require.Equal(t, []string{"Thu 16 08:15"}, g.walk("16 00:15", "16 08:15"))
	assert.Equal(t, pushTitle, g.sent.all()[0].payload.Title)
}

func TestTimedMute_EndedByThePlayer(t *testing.T) {
	t.Run("the reminders start again an hour on, under the ordinary titles", func(t *testing.T) {
		g := newLadderGame(t)
		g.movedAt("01 21:00")
		require.Len(t, g.walk("13 10:15", "13 20:15"), 2)
		muteSeat(t, g.q, g.waitee.ID, g.at("20 12:00"))

		unmute(t, g.q, g.waitee.ID, g.at("14 10:00"))

		assert.Nil(t, mutedUntil(t, g.q, g.waitee.ID))
		row := g.row()
		assert.EqualValues(t, 0, row.Step)
		assert.True(t, g.at("14 10:00").Equal(row.LadderStartedAt.Time))
		assert.True(t, g.at("14 11:00").Equal(row.DueAt.Time))
		assert.Equal(t, []string{"Tue 14 11:15"}, g.walk("14 10:15", "14 11:15"))
		assert.Equal(t, pushTitle, g.sent.all()[2].payload.Title)
	})

	t.Run("a mute that ran out before this wait began leaves its ladder alone", func(t *testing.T) {
		g := newLadderGame(t)
		g.movedAt("01 21:00")
		muteSeat(t, g.q, g.waitee.ID, g.at("10 12:00"))
		require.Len(t, g.walk("13 10:15", "13 20:15"), 2)
		before := g.row()

		unmute(t, g.q, g.waitee.ID, g.at("14 10:00"))

		assert.Nil(t, mutedUntil(t, g.q, g.waitee.ID), "the column is still cleared")
		assert.Equal(t, before, g.row())
	})

	t.Run("a mute set since the caller read is left", func(t *testing.T) {
		g := newLadderGame(t)
		g.tick(g.at("13 10:15"))
		muteSeat(t, g.q, g.waitee.ID, g.at("15 12:00"))
		read, err := g.q.GetPlayerByID(context.Background(), g.waitee.ID)
		require.NoError(t, err)
		muteSeat(t, g.q, g.waitee.ID, g.at("25 12:00"))

		require.NoError(t, endSeatMute(context.Background(), g.q, g.waitee.ID, read.MutedUntil, g.at("13 11:00")))

		require.NotNil(t, mutedUntil(t, g.q, g.waitee.ID))
		assert.True(t, g.at("25 12:00").Equal(*mutedUntil(t, g.q, g.waitee.ID)))
	})
}

// Mute, Unmute and a move can each land while the check is mid-send, between
// listing the waits and claiming them. The claim then leaves that wait alone.
func TestTimedMute_LandingWhileTheCheckIsSending(t *testing.T) {
	cases := map[string]struct {
		before, during func(t *testing.T, g *ladderGame)
		claimed        bool
	}{
		"nothing lands (the control)": {claimed: true},
		"a mute": {during: func(t *testing.T, g *ladderGame) {
			muteSeat(t, g.q, g.waitee.ID, g.at("20 12:00"))
		}},
		// Back to step 0 from step 0, mute gone again: only the ladder's start
		// tells the two apart.
		"a mute and an Unmute": {during: func(t *testing.T, g *ladderGame) {
			muteSeat(t, g.q, g.waitee.ID, g.at("20 12:00"))
			unmute(t, g.q, g.waitee.ID, g.at("13 11:10"))
		}},
		"a move, of a mute that had run out": {
			before: func(t *testing.T, g *ladderGame) { muteSeat(t, g.q, g.waitee.ID, g.at("13 11:00")) },
			during: func(t *testing.T, g *ladderGame) { unmute(t, g.q, g.waitee.ID, g.at("13 11:10")) },
		},
		"a new mute, over one that had run out": {
			before: func(t *testing.T, g *ladderGame) { muteSeat(t, g.q, g.waitee.ID, g.at("13 11:00")) },
			during: func(t *testing.T, g *ladderGame) { muteSeat(t, g.q, g.waitee.ID, g.at("20 12:00")) },
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			ctx := context.Background()
			g.tick(g.at("13 10:15"))
			if tc.before != nil {
				tc.before(t, g)
			}
			slot := g.at("13 11:15")
			accounts := g.accounts(slot)
			require.Len(t, accounts, 1)
			a := accounts[0]
			require.Len(t, a.waits, 1)
			require.True(t, due(a.waits[0], slot))

			if tc.during != nil {
				tc.during(t, g)
			}
			wantRow, wantMute := g.row(), mutedUntil(t, g.q, g.waitee.ID)
			counts := advanceWaits(ctx, g.store, slog.Default(), a, a.waits, nil, false, slot)

			if tc.claimed {
				assert.Len(t, counts, 1)
				assert.EqualValues(t, 1, g.row().Step)
				return
			}
			assert.Empty(t, counts, "not claimed, so not sent")
			assert.Equal(t, wantRow, g.row())
			assert.Equal(t, wantMute, mutedUntil(t, g.q, g.waitee.ID), "and no new mute wiped")
		})
	}
}

// One table's mute runs out while another waits: the push that lists both says
// the reminders are back.
func TestTimedMute_TheTitleWinsOverSeveralTables(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	g.secondTable()
	muteSeat(t, g.q, g.waitee.ID, g.at("14 11:00"))
	require.NotEmpty(t, g.walk("13 10:15", "14 10:45"), "the other table's reminders go on")
	before := len(g.sent.all())

	require.Equal(t, []string{"Tue 14 11:15"}, g.walk("14 11:15", "14 11:15"))

	got := g.sent.all()[before].payload
	assert.Equal(t, backOnTitle, got.Title)
	assert.Contains(t, got.Body, "Waiting a day with ")
	assert.Contains(t, got.Body, " · ")
}

// A table in use is listed but not reminded, so its ended mute doesn't name the
// push the other table sends.
func TestTimedMute_ASkippedTableDoesNotNameThePush(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	_, other := g.secondTable()
	muteSeat(t, g.q, g.waitee.ID, g.at("14 11:00"))
	require.NotEmpty(t, g.walk("13 10:15", "14 10:45"))
	before := len(g.sent.all())
	g.used[g.waitee.ID] = g.at("14 11:10")
	// The other table's reminder is due at the same check in its own right.
	g.exec(`UPDATE pending_notifications SET due_at = $2 WHERE player_id = $1`, other.ID, g.at("14 11:00"))

	require.Equal(t, []string{"Tue 14 11:15"}, g.walk("14 11:15", "14 11:15"))

	got := g.sent.all()[before].payload
	assert.NotEqual(t, backOnTitle, got.Title)
	assert.Contains(t, got.Body, " · ")
}

// An archived table's wait is left alone, so that a table that comes back to life
// gets the whole new ladder.
func TestTimedMute_AnArchivedTableStartsAgainWhenItRevives(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	g.tick(g.at("13 10:15"))
	muteSeat(t, g.q, g.waitee.ID, g.at("14 11:00"))
	g.archive(g.tg)

	assert.Empty(t, g.walk("13 10:45", "16 10:15"))
	assert.NotNil(t, mutedUntil(t, g.q, g.waitee.ID))
	assert.EqualValues(t, 0, g.row().Step)

	g.revive(g.tg)
	require.Equal(t, []string{"Thu 16 10:45"}, g.walk("16 10:45", "16 10:45"))
	assert.Equal(t, backOnTitle, g.sent.all()[0].payload.Title)
	assert.EqualValues(t, 1, g.row().Step)
}

func TestTimedMute_RestartedWaitsAreCountedApart(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	muteSeat(t, g.q, g.waitee.ID, g.at("14 11:00"))
	require.Len(t, g.walk("13 10:15", "14 11:15"), 1)

	g.focus(g.tg, g.tg.Players[1])
	g.tick(g.at("14 11:45"))

	assert.EqualValues(t, 1, g.stats()["wait_ended_after_1_restarted"])
	assert.Zero(t, g.stats()["wait_ended_after_1"])
}

// ── A move ends the mute ──────────────────────────────────────────────────────

// mutedScene is a turn scene waiting on players[1], whose account also sits at a
// second table, both seats muted.
type mutedScene struct {
	*pingScene

	g     *ladderGame
	other dbgen.Player
}

func newMutedScene(t *testing.T) *mutedScene {
	t.Helper()
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	_, other := g.secondTable()
	until := time.Now().Add(72 * time.Hour)
	muteSeat(t, g.q, ps.pid(1), until)
	muteSeat(t, g.q, other.ID, until)
	g.tick(time.Now())
	return &mutedScene{pingScene: ps, g: g, other: other}
}

func (ms *mutedScene) assertEnded(t *testing.T, ended bool, why string) {
	t.Helper()
	got := mutedUntil(t, ms.q, ms.pid(1))
	assert.Equalf(t, ended, got == nil, "%s: muted until %v", why, got)
	assert.NotNil(t, mutedUntil(t, ms.q, ms.other.ID), "%s: the other table's mute is left", why)
}

func TestMoveEndsMute_OnlyItsOwnTablesAndOnlyForAMove(t *testing.T) {
	ms := newMutedScene(t)
	scene := ms.tablePath("/scenes/" + strconv.FormatInt(ms.activeSceneID(), 10) + "/answer")

	code, _ := ms.do("GET", 1, ms.tablePath("/state"), nil)
	require.Equal(t, http.StatusOK, code)
	ms.assertEnded(t, false, "a read")

	code, out := ms.do("POST", 1, scene, map[string]any{"answer": "sing"})
	require.Equal(t, http.StatusBadRequest, code, "%v", out)
	ms.assertEnded(t, false, "a refused move")

	ms.talk(t, 1, "brb")
	ms.talk(t, 1, "back soon "+tokP(ms.pid(0)))
	ms.assertEnded(t, false, "chat, a mention included")

	before := ms.g.row()
	require.Equal(t, http.StatusOK, ms.answer(t, 1, "nothing_to_add", true))
	ms.assertEnded(t, true, "a move")
	row := ms.g.row()
	assert.EqualValues(t, 0, row.Step)
	assert.True(t, row.LadderStartedAt.Valid, "the wait that is still there starts its ladder again")
	assert.WithinDuration(t, time.Now().Add(time.Hour), row.DueAt.Time, time.Minute)
	assert.Equal(t, before.FirstWaitingAt, row.FirstWaitingAt)
}

// sayKeyed posts as seat under an Idempotency-Key, as the chat box does.
func (ms *mutedScene) sayKeyed(t *testing.T, seat int, key string, body map[string]any) (int, map[string]any) {
	t.Helper()
	buf, err := json.Marshal(body)
	require.NoError(t, err)
	req := httptest.NewRequest(http.MethodPost, ms.tablePath("/posts"), bytes.NewReader(buf))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: ms.tokens[seat]})
	req.Header.Set("Idempotency-Key", key)
	rec := httptest.NewRecorder()
	serveGuarded(t, ms.router, rec, req)
	out := map[string]any{}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
	return rec.Code, out
}

// An in-character line in a turn scene is a move, though chat isn't. The repeat
// of one already saved is not another.
func TestMoveEndsMute_ASceneLineInCharacterDoes(t *testing.T) {
	ms := newMutedScene(t)
	body := map[string]any{"body": "Aye.", "speaking_as_asset_id": ms.claimed.ID}
	key := "6f0d5f8e-7d0b-4c8a-9a2e-3c1a7b5d9e10"

	code, out := ms.sayKeyed(t, 1, key, body)
	require.Equal(t, http.StatusCreated, code, "%v", out)
	ms.assertEnded(t, true, "a line in character")

	muteSeat(t, ms.q, ms.pid(1), time.Now().Add(72*time.Hour))
	code, out = ms.sayKeyed(t, 1, key, body)
	require.Equal(t, http.StatusOK, code, "%v", out)
	ms.assertEnded(t, false, "the same post sent again")
}

// A mute that has run out is still ended by a move, so no later push says the
// reminders are back.
func TestMoveEndsMute_OneThatHasRunOutToo(t *testing.T) {
	ms := newMutedScene(t)
	muteSeat(t, ms.q, ms.pid(1), time.Now().Add(-time.Minute))

	require.Equal(t, http.StatusOK, ms.answer(t, 1, "nothing_to_add", true))

	ms.assertEnded(t, true, "a move after it ran out")
}

// A move that names an asset, not a table, ends the mute of that asset's table.
func TestMoveEndsMute_ByTheTableOfWhatTheMoveNames(t *testing.T) {
	ms := newMutedScene(t)
	peer := createTestPeer(t, ms.q, ms.tg.Game.ID, ms.pid(1), "Lady Ash", false)

	code, out := ms.do("PUT", 1, "/api/assets/"+strconv.FormatInt(peer.ID, 10),
		map[string]any{"name": "Lady Ashe"})
	require.Equal(t, http.StatusOK, code, "%v", out)

	ms.assertEnded(t, true, "renaming an asset")
}

// The move's status is written before the mute is ended, so a failure there is
// only logged. A seat with no mute costs no statement.
func TestMoveEndsMute_AFailureLeavesTheMoveAnswered(t *testing.T) {
	ms := newMutedScene(t)
	broken := &failingQuery{pool: ms.pool, name: "EndSeatMute"}
	router := mountedRouter(&db.Store{Pool: ms.pool, Q: dbgen.New(broken)}, hub.NewManager())
	scene := ms.tablePath("/scenes/" + strconv.FormatInt(ms.activeSceneID(), 10) + "/answer")
	send := func(seat int) int {
		t.Helper()
		ms.router = router
		code, _ := ms.do("POST", seat, scene, map[string]any{"answer": "nothing_to_add", "on": true})
		return code
	}

	assert.Equal(t, http.StatusOK, send(1))
	require.True(t, broken.ran, "EndSeatMute never ran, so this tests nothing")
	ms.assertEnded(t, false, "the statement failed")

	_, err := ms.pool.Exec(context.Background(), `UPDATE players SET muted_until = NULL WHERE id = $1`, ms.pid(1))
	require.NoError(t, err)
	broken.ran, broken.runs = false, 0
	assert.Equal(t, http.StatusOK, send(1))
	assert.False(t, broken.ran, "nothing to end, nothing sent")
}

// A player speaks, and mutes before the check has seen it: the check remakes the
// wait's row for the line they posted, and the mute still holds.
func TestTimedMute_APostJustBeforeMutingKeepsTheMute(t *testing.T) {
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	require.Len(t, g.walk("13 10:15", "13 11:15"), 1)
	ps.speak(t, 1, ps.claimed, "Aye.")
	ps.speak(t, 0, ps.mine, "And?")
	muteSeat(t, g.q, ps.pid(1), g.at("20 12:00"))

	assert.Empty(t, g.walk("13 11:45", "14 12:15"))
	assert.EqualValues(t, 0, g.row().Step, "the row was remade")
	assert.NotNil(t, mutedUntil(t, g.q, ps.pid(1)))
}

// A mute set while a wait that began with a scene had sent nothing: when it runs
// out the push takes the ordinary words, not the scene's opening ones.
func TestTimedMute_ASceneWaitStartsAgainInOrdinaryWords(t *testing.T) {
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	muteSeat(t, g.q, ps.pid(1), g.at("13 12:00"))

	require.Equal(t, []string{"Mon 13 12:15"}, g.walk("13 10:15", "13 12:15"))

	got := g.sent.all()[0].payload
	assert.Equal(t, backOnTitle, got.Title)
	assert.Contains(t, got.Body, "Waiting on you for 2 hours in "+ps.tg.Players[0].DisplayName+"'s scene")
}
