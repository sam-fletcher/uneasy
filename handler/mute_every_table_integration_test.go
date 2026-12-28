//go:build integration

package handler

// mute_every_table_integration_test.go — the mute on every table (owner,
// 2026-12-25: DECISIONS "Quieter reminders"; handler/mute.go): what it silences
// beside a table's own mute, the four ways it ends, and the lock order that
// keeps the statements which touch it from deadlocking. A table's own mute is in
// timed_mute_integration_test.go.

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// muteAll mutes every table of an account until until, as the Profile does.
func muteAll(t *testing.T, q *dbgen.Queries, accountID int64, until time.Time) {
	t.Helper()
	_, err := q.SetAccountMute(context.Background(), dbgen.SetAccountMuteParams{
		AccountID: accountID, MutedUntil: slotTime(until),
	})
	require.NoError(t, err)
}

// accountMute is the account's mute as stored.
func accountMute(t *testing.T, q *dbgen.Queries, accountID int64) pgtype.Timestamptz {
	t.Helper()
	a, err := q.GetAccountByID(context.Background(), accountID)
	require.NoError(t, err)
	return a.MutedUntil
}

// unmuteAll ends the mute on every table as Unmute does, at now.
func unmuteAll(t *testing.T, q *dbgen.Queries, accountID int64, now time.Time) {
	t.Helper()
	_, err := endAccountMute(context.Background(), q, accountID, accountMute(t, q, accountID), nil, now)
	require.NoError(t, err)
}

// seatOf is a seat's row as a request would read it.
func seatOf(t *testing.T, q *dbgen.Queries, playerID int64) *dbgen.Player {
	t.Helper()
	p, err := q.GetPlayerByID(context.Background(), playerID)
	require.NoError(t, err)
	return &p
}

// ── It runs out ───────────────────────────────────────────────────────────────

// Every table waiting on the player starts its ladder again in one push: one
// that had sent its last, and one whose wait began while the mute ran. The
// account's mute stays, as a past date.
func TestMuteEveryTable_RunningOutStartsEveryWaitAgain(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	require.Len(t, g.walk("13 10:15", "20 23:45"), reminderSteps, "the first table has had its five")
	muteAll(t, g.q, g.waitee.AccountID, g.at("23 12:00"))
	tg, seat := g.secondTable()
	g.focus(tg, seat)

	assert.Empty(t, g.walk("21 10:15", "23 11:45"), "nothing from either while muted")
	before := len(g.sent.all())
	require.Equal(t, []string{"Thu 23 12:15"}, g.walk("23 12:15", "23 12:15"))

	got := g.sent.all()[before].payload
	assert.Equal(t, backOnTitle, got.Title)
	assert.Contains(t, got.Body, " · ", "both tables in the one push")
	for _, id := range []int64{g.waitee.ID, seat.ID} {
		row := g.rowOf(id)
		assert.EqualValues(t, 1, row.Step)
		assert.True(t, g.at("23 12:15").Equal(row.LadderStartedAt.Time))
	}
	mute := accountMute(t, g.q, g.waitee.AccountID)
	require.True(t, mute.Valid, "the check leaves the account's mute")
	assert.True(t, g.at("23 12:00").Equal(mute.Time))

	g.walk("23 12:45", "31 23:45")
	for _, later := range g.sent.all()[before+1:] {
		assert.NotEqual(t, backOnTitle, later.payload.Title, "said once")
	}
}

// A lone wait that had sent its last: nothing else is due, and the mute running
// out is what brings it back.
func TestMuteEveryTable_AfterTheLastReminderSendsFiveMore(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	require.Len(t, g.walk("13 10:15", "20 23:45"), reminderSteps)
	muteSeat(t, g.q, g.waitee.ID, g.at("01 12:00"))
	muteAll(t, g.q, g.waitee.AccountID, g.at("23 12:00"))

	pushes := g.walk("21 10:15", "31 23:45")

	assert.Equal(t,
		[]string{"Thu 23 12:15", "Thu 23 21:15", "Fri 24 21:15", "Sun 26 21:15", "Thu 30 21:15"},
		pushes)
	assert.Equal(t,
		[]string{backOnTitle, stillPushTitle, stillPushTitle, stillPushTitle, lastPushTitle},
		pushTitles(g.sent.all()[reminderSteps:]))
}

// Muted when it was nobody's move: the wait that then starts is silent, and is
// back on when the mute runs out. One that begins after it takes the ordinary
// ladder.
func TestMuteEveryTable_AWaitThatBeginsDuringOrAfterIt(t *testing.T) {
	for name, tc := range map[string]struct {
		until, title, first string
	}{
		"during": {until: "15 12:00", title: backOnTitle, first: "Wed 15 12:15"},
		"after":  {until: "12 12:00", title: pushTitle, first: "Mon 13 11:15"},
	} {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			g.movedAt("01 21:00")
			g.focus(g.tg, g.tg.Players[1])
			muteAll(t, g.q, g.waitee.AccountID, g.at(tc.until))
			g.focus(g.tg, g.waitee)

			pushes := g.walk("13 10:15", "15 12:15")

			require.NotEmpty(t, pushes)
			assert.Equal(t, tc.first, pushes[0])
			assert.Equal(t, tc.title, g.sent.all()[0].payload.Title)
		})
	}
}

func TestMuteEveryTable_RunningOutAtNightWaitsForTheMorning(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	muteAll(t, g.q, g.waitee.AccountID, g.at("15 23:30"))

	assert.Empty(t, g.walk("13 10:15", "16 07:45"))
	require.Equal(t, []string{"Thu 16 08:15"}, g.walk("16 08:15", "16 08:15"))
	assert.Equal(t, backOnTitle, g.sent.all()[0].payload.Title)
}

// With a table's own mute too, the later end counts, and each table says it is
// back once.
func TestMuteEveryTable_TheLaterOfTheTwoCounts(t *testing.T) {
	for name, tc := range map[string]struct{ table, every string }{
		"the table's ends first": {table: "14 11:00", every: "15 12:00"},
		"the table's ends later": {table: "15 12:00", every: "14 11:00"},
		"both at one check":      {table: "15 12:00", every: "15 12:00"},
	} {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			g.movedAt("01 21:00")
			g.tick(g.at("13 10:15"))
			muteSeat(t, g.q, g.waitee.ID, g.at(tc.table))
			muteAll(t, g.q, g.waitee.AccountID, g.at(tc.every))

			require.Equal(t, []string{"Wed 15 12:15"}, g.walk("13 10:45", "15 12:15"))
			assert.Equal(t, backOnTitle, g.sent.all()[0].payload.Title)
			assert.Nil(t, mutedUntil(t, g.q, g.waitee.ID), "claiming it cleared the table's")
		})
	}
}

// The account's mute outlives the check that ran it out, so a table that was
// archived then still starts again when it comes back.
func TestMuteEveryTable_AnArchivedTableStartsAgainWhenItRevives(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	tg, seat := g.secondTable()
	g.focus(tg, seat)
	g.tick(g.at("13 10:15"))
	muteAll(t, g.q, g.waitee.AccountID, g.at("14 11:00"))
	g.archive(tg)

	require.Equal(t, []string{"Tue 14 11:15"}, g.walk("13 10:45", "14 11:15"), "the live table")
	assert.NotContains(t, g.sent.all()[0].payload.Body, " · ", "the archived one is not listed")
	assert.EqualValues(t, 0, g.rowOf(seat.ID).Step, "nor moved")

	g.revive(tg)
	require.Equal(t, []string{"Tue 14 11:45"}, g.walk("14 11:45", "14 11:45"))
	assert.Equal(t, backOnTitle, g.sent.all()[1].payload.Title)
}

func TestMuteEveryTable_AnEndedTableSendsNothing(t *testing.T) {
	g := newLadderGame(t)
	g.tick(g.at("13 10:15"))
	muteAll(t, g.q, g.waitee.AccountID, g.at("14 11:00"))
	g.exec(`UPDATE games SET phase = $2 WHERE id = $1`, g.tg.Game.ID, model.PhaseEnded)

	assert.Empty(t, g.walk("14 11:15", "15 11:15"))
}

// A claim that fails marks nothing: the next check still finds the mute run out.
func TestMuteEveryTable_AFailedClaimIsRetried(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	g.tick(g.at("13 10:15"))
	muteAll(t, g.q, g.waitee.AccountID, g.at("14 11:00"))
	broken := &failingQuery{pool: g.pool, name: "AdvancePendingNotifications"}

	RunNotificationTick(context.Background(), &db.Store{Pool: g.pool, Q: dbgen.New(broken)},
		slog.Default(), g.used, g.at("14 11:15"))

	require.True(t, broken.ran)
	require.Empty(t, g.sent.all())
	require.Equal(t, []string{"Tue 14 11:45"}, g.walk("14 11:45", "14 11:45"))
	assert.Equal(t, backOnTitle, g.sent.all()[0].payload.Title)
}

// The claim matches the account's mute it listed: one set, ended or replaced
// since leaves the wait alone.
func TestMuteEveryTable_LandingWhileTheCheckIsSending(t *testing.T) {
	ranOutBefore := func(t *testing.T, g *ladderGame) { muteAll(t, g.q, g.waitee.AccountID, g.at("13 11:00")) }
	cases := map[string]struct {
		before, during func(t *testing.T, g *ladderGame)
	}{
		"a mute": {during: func(t *testing.T, g *ladderGame) {
			muteAll(t, g.q, g.waitee.AccountID, g.at("20 12:00"))
		}},
		"a new mute, over one that had run out": {before: ranOutBefore, during: func(t *testing.T, g *ladderGame) {
			muteAll(t, g.q, g.waitee.AccountID, g.at("20 12:00"))
		}},
		"an Unmute, of one that had run out": {before: ranOutBefore, during: func(t *testing.T, g *ladderGame) {
			unmuteAll(t, g.q, g.waitee.AccountID, g.at("13 11:10"))
		}},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			g.tick(g.at("13 10:15"))
			if tc.before != nil {
				tc.before(t, g)
			}
			slot := g.at("13 11:15")
			a := g.accounts(slot)[0]
			tc.during(t, g)
			row, mute := g.row(), accountMute(t, g.q, g.waitee.AccountID)

			counts := advanceWaits(context.Background(), g.store, slog.Default(), a, a.waits, nil, false, slot)

			assert.Empty(t, counts, "not claimed, so not sent")
			assert.Equal(t, row, g.row())
			assert.Equal(t, mute, accountMute(t, g.q, g.waitee.AccountID))
		})
	}
}

// ── Unmute ────────────────────────────────────────────────────────────────────

// Unmute starts again what it alone was keeping quiet, the first an hour away. A
// table whose own mute is still running keeps it, and a wait that began after the
// mute ran out keeps its ladder.
func TestMuteEveryTable_Unmute(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	quiet, quietSeat := g.secondTable()
	g.focus(quiet, quietSeat)
	ranOut, ranOutSeat := g.secondTable()
	g.focus(ranOut, ranOutSeat)
	g.tick(g.at("13 10:15"))
	muteSeat(t, g.q, quietSeat.ID, g.at("25 12:00"))
	muteSeat(t, g.q, ranOutSeat.ID, g.at("13 11:00"))
	muteAll(t, g.q, g.waitee.AccountID, g.at("20 12:00"))
	kept := g.rowOf(quietSeat.ID)

	unmuteAll(t, g.q, g.waitee.AccountID, g.at("14 10:00"))

	assert.False(t, accountMute(t, g.q, g.waitee.AccountID).Valid)
	for name, id := range map[string]int64{"covered": g.waitee.ID, "its own mute had run out": ranOutSeat.ID} {
		row := g.rowOf(id)
		assert.True(t, g.at("14 10:00").Equal(row.LadderStartedAt.Time), name)
		assert.True(t, g.at("14 11:00").Equal(row.DueAt.Time), name)
	}
	assert.Equal(t, kept, g.rowOf(quietSeat.ID), "its own mute still covers it")
	require.NotNil(t, mutedUntil(t, g.q, quietSeat.ID), "and is left")
	assert.NotNil(t, mutedUntil(t, g.q, ranOutSeat.ID), "Unmute ends no table's own")
}

func TestMuteEveryTable_UnmuteLeavesAWaitThatWasNeverMuted(t *testing.T) {
	g := newLadderGame(t)
	g.movedAt("01 21:00")
	muteAll(t, g.q, g.waitee.AccountID, g.at("10 12:00"))
	require.Len(t, g.walk("13 10:15", "13 20:15"), 2)
	before := g.row()

	unmuteAll(t, g.q, g.waitee.AccountID, g.at("14 10:00"))

	assert.False(t, accountMute(t, g.q, g.waitee.AccountID).Valid, "the past date is cleared")
	assert.Equal(t, before, g.row())
}

// Each mute is matched against what the caller read, so one set since is left
// and the other still ends.
func TestMuteEveryTable_AMoveLeavesAMuteSetSinceItWasRead(t *testing.T) {
	for name, tc := range map[string]struct {
		newer      func(t *testing.T, g *ladderGame)
		every, own bool // still muted afterwards
		restarted  bool
	}{
		"a newer mute on every table": {
			newer: func(t *testing.T, g *ladderGame) { muteAll(t, g.q, g.waitee.AccountID, g.at("25 12:00")) },
			every: true,
		},
		"a newer mute on the table": {
			newer: func(t *testing.T, g *ladderGame) { muteSeat(t, g.q, g.waitee.ID, g.at("25 12:00")) },
			own:   true,
		},
		"neither (the control)": {restarted: true},
	} {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			g.tick(g.at("13 10:15"))
			muteSeat(t, g.q, g.waitee.ID, g.at("20 12:00"))
			muteAll(t, g.q, g.waitee.AccountID, g.at("20 12:00"))
			read := accountMute(t, g.q, g.waitee.AccountID)
			seat := seatOf(t, g.q, g.waitee.ID)
			if tc.newer != nil {
				tc.newer(t, g)
			}

			left, err := endAccountMute(context.Background(), g.q, g.waitee.AccountID, read, seat, g.at("13 11:00"))

			require.NoError(t, err)
			assert.Equal(t, tc.every, left.Valid, "what it answers")
			assert.Equal(t, tc.every, accountMute(t, g.q, g.waitee.AccountID).Valid, "every table")
			assert.Equal(t, tc.own, mutedUntil(t, g.q, g.waitee.ID) != nil, "this table")
			assert.Equal(t, tc.restarted, g.row().LadderStartedAt.Valid, "a wait still covered is left")
		})
	}
}

// jsonAt is the value at keys in a JSON object.
func jsonAt[T any](t *testing.T, body []byte, keys ...string) T {
	t.Helper()
	raw := json.RawMessage(body)
	for _, key := range keys {
		var object map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(raw, &object))
		value, ok := object[key]
		require.True(t, ok, "no %q in %s", key, raw)
		raw = value
	}
	var out T
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

// A move that ends both mutes starts a wait again if its ladder began before the
// later of the two, whichever that is.
func TestMuteEveryTable_AMoveJudgesByTheLaterEnd(t *testing.T) {
	for name, tc := range map[string]struct{ own, every string }{
		"the table's ran out before the wait": {own: "10 12:00", every: "20 12:00"},
		"every table's ran out before it":     {own: "20 12:00", every: "10 12:00"},
	} {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			g.tick(g.at("13 10:15"))
			muteSeat(t, g.q, g.waitee.ID, g.at(tc.own))
			muteAll(t, g.q, g.waitee.AccountID, g.at(tc.every))
			read, seat := accountMute(t, g.q, g.waitee.AccountID), seatOf(t, g.q, g.waitee.ID)

			_, err := endAccountMute(context.Background(), g.q, g.waitee.AccountID, read, seat, g.at("14 10:00"))

			require.NoError(t, err)
			assert.True(t, g.at("14 10:00").Equal(g.row().LadderStartedAt.Time))
		})
	}
}

// ── A move ────────────────────────────────────────────────────────────────────

// mutedEverywhere is a turn scene waiting on players[1], whose account is muted
// on every table and also sits at two more: one with a mute of its own, one
// without. moved says whether the scene's table is muted on its own as well.
type mutedEverywhere struct {
	*pingScene

	g                 *ladderGame
	account           int64
	quiet, plain      dbgen.Player
	quietAt, plainAt  testGame
	quietRow, herePre dbgen.PendingNotification
}

func newMutedEverywhere(t *testing.T, ownHere bool) *mutedEverywhere {
	t.Helper()
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	m := &mutedEverywhere{pingScene: ps, g: g, account: ps.tg.Players[1].AccountID}
	m.quietAt, m.quiet = g.secondTable()
	g.focus(m.quietAt, m.quiet)
	m.plainAt, m.plain = g.secondTable()
	g.focus(m.plainAt, m.plain)
	until := time.Now().Add(72 * time.Hour)
	muteSeat(t, g.q, m.quiet.ID, until)
	if ownHere {
		muteSeat(t, g.q, ps.pid(1), until)
	}
	muteAll(t, g.q, m.account, until)
	g.tick(time.Now())
	m.quietRow, m.herePre = g.rowOf(m.quiet.ID), g.rowOf(ps.pid(1))
	return m
}

func (m *mutedEverywhere) assertEnded(t *testing.T, why string) {
	t.Helper()
	assert.Falsef(t, accountMute(t, m.q, m.account).Valid, "%s: the mute on every table", why)
	assert.Nilf(t, mutedUntil(t, m.q, m.pid(1)), "%s: this table's own", why)
	assert.NotNilf(t, mutedUntil(t, m.q, m.quiet.ID), "%s: another table's own is left", why)
	assert.Equalf(t, m.quietRow, m.g.rowOf(m.quiet.ID), "%s: and its wait", why)
	assert.Truef(t, m.g.rowOf(m.pid(1)).LadderStartedAt.Valid, "%s: this wait starts again", why)
	assert.Truef(t, m.g.rowOf(m.plain.ID).LadderStartedAt.Valid, "%s: and the other muted table's", why)
}

func (m *mutedEverywhere) assertStillMuted(t *testing.T, why string) {
	t.Helper()
	assert.Truef(t, accountMute(t, m.q, m.account).Valid, "%s: the mute on every table", why)
	assert.Equalf(t, m.herePre, m.g.rowOf(m.pid(1)), "%s: this wait", why)
}

func TestMoveEndsMute_EveryTableToo(t *testing.T) {
	for name, ownHere := range map[string]bool{"with the table's own": true, "with no mute on the seat": false} {
		t.Run(name, func(t *testing.T) {
			m := newMutedEverywhere(t, ownHere)
			scene := m.tablePath("/scenes/" + strconv.FormatInt(m.activeSceneID(), 10) + "/answer")

			code, out := m.do("POST", 1, scene, map[string]any{"answer": "sing"})
			require.Equal(t, http.StatusBadRequest, code, "%v", out)
			m.assertStillMuted(t, "a refused move")
			m.talk(t, 1, "brb "+tokP(m.pid(0)))
			m.assertStillMuted(t, "chat, a mention included")

			require.Equal(t, http.StatusOK, m.answer(t, 1, "nothing_to_add", true))
			m.assertEnded(t, "a move")
		})
	}
}

func TestMoveEndsMute_ASceneLineInCharacterEndsEveryTables(t *testing.T) {
	for name, ownHere := range map[string]bool{"with the table's own": true, "with no mute on the seat": false} {
		t.Run(name, func(t *testing.T) {
			m := newMutedEverywhere(t, ownHere)

			m.speak(t, 1, m.claimed, "Aye.")

			m.assertEnded(t, "a line in character")
		})
	}
}

// send makes one request as an account of the ladder game, through the served
// routes.
func (g *ladderGame) send(accountID int64, method, path, body string) *httptest.ResponseRecorder {
	g.t.Helper()
	token, err := db.NewCookieToken()
	require.NoError(g.t, err)
	g.exec(`INSERT INTO sessions (token, account_id) VALUES ($1, $2)`, token, accountID)
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: token})
	rec := httptest.NewRecorder()
	mountedRouter(g.store, hub.NewManager()).ServeHTTP(rec, req)
	return rec
}

// Joining a table isn't a turn.
func TestMoveEndsMute_JoiningATableEndsNothing(t *testing.T) {
	g := newLadderGame(t)
	other := newTestGame(t, g.q, 2)
	made := g.send(other.Players[0].AccountID, http.MethodPost, "/api/tables", "")
	require.Equal(t, http.StatusCreated, made.Code, made.Body.String())
	code := jsonAt[string](t, made.Body.Bytes(), "game", "join_code")
	muteAll(t, g.q, g.waitee.AccountID, time.Now().Add(72*time.Hour))

	joined := g.send(g.waitee.AccountID, http.MethodPost, "/api/tables/join", `{"join_code":"`+code+`"}`)

	require.Equal(t, http.StatusCreated, joined.Code, joined.Body.String())
	assert.True(t, accountMute(t, g.q, g.waitee.AccountID).Valid)
}

// A player who has never muted costs a move nothing: with their account row held
// by another transaction, the move still finishes.
func TestMoveEndsMute_WithNoMuteTheAccountIsNotTouched(t *testing.T) {
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	tx := holdLock(t, g.pool, `SELECT 1 FROM accounts WHERE id = $1 FOR NO KEY UPDATE`, ps.tg.Players[1].AccountID)
	defer func() { _ = tx.Rollback(context.Background()) }()

	done := make(chan int, 1)
	go func() { done <- ps.answer(t, 1, "nothing_to_add", true) }()

	select {
	case code := <-done:
		assert.Equal(t, http.StatusOK, code)
	case <-time.After(3 * time.Second):
		t.Error("the move waited on the account row")
		require.NoError(t, tx.Rollback(context.Background()))
		<-done
	}
}

// ── The route ─────────────────────────────────────────────────────────────────

// Each length mutes for that many days from the tap, a second replacing the
// first; Unmute ends it; anything else changes nothing.
func TestSetMuteEveryTable(t *testing.T) {
	g := newLadderGame(t)
	g.endWait(g.waitee.ID, g.tg.Game.ID, time.Now().Add(-9*24*time.Hour))
	const path = "/api/accounts/me/reminder-mute"
	tap := func(body string) (int, *time.Time) {
		t.Helper()
		rec := g.send(g.waitee.AccountID, http.MethodPost, path, body)
		if rec.Code != http.StatusOK {
			return rec.Code, nil
		}
		return rec.Code, jsonAt[*time.Time](t, rec.Body.Bytes(), "muted_until")
	}

	for _, days := range []int{21, 3, 7} {
		code, until := tap(`{"days":` + strconv.Itoa(days) + `}`)
		require.Equal(t, http.StatusOK, code)
		require.NotNil(t, until, "%d days", days)
		assert.WithinDuration(t, time.Now().Add(time.Duration(days)*24*time.Hour), *until, time.Minute)
		assert.True(t, until.Equal(accountMute(t, g.q, g.waitee.AccountID).Time))
	}
	assert.Nil(t, mutedUntil(t, g.q, g.waitee.ID), "no table's own mute is set")
	assert.False(t, g.exhausted(0), "muted outranks ended")

	mute := accountMute(t, g.q, g.waitee.AccountID)
	for _, body := range []string{``, `{}`, `{"days":5}`, `{"unmute":false}`, `{"days":7,"unmute":true}`} {
		code, _ := tap(body)
		assert.Equal(t, http.StatusBadRequest, code, "body %q", body)
		assert.Equal(t, mute, accountMute(t, g.q, g.waitee.AccountID), "body %q", body)
	}

	for range 2 {
		code, until := tap(`{"unmute":true}`)
		require.Equal(t, http.StatusOK, code)
		assert.Nil(t, until)
		assert.False(t, accountMute(t, g.q, g.waitee.AccountID).Valid)
	}
	assert.EqualValues(t, 0, g.row().Step, "Unmute starts the ended wait again")
}

// A mute on every table that has run out stays stored, and is told as none: by
// the list of tables, and by an Unmute that finds it was replaced by one.
func TestMuteEveryTable_ARunOutMuteIsToldAsNone(t *testing.T) {
	g := newLadderGame(t)
	ctx := context.Background()
	muteAll(t, g.q, g.waitee.AccountID, time.Now().Add(-time.Minute))

	list := g.send(g.waitee.AccountID, http.MethodGet, "/api/accounts/me/tables", "")
	require.Equal(t, http.StatusOK, list.Code)
	assert.Nil(t, jsonAt[*time.Time](t, list.Body.Bytes(), "muted_until"))

	// The request reads a running mute as it comes in, and waits for the row while
	// another transaction puts a run-out one in its place.
	muteAll(t, g.q, g.waitee.AccountID, time.Now().Add(72*time.Hour))
	tx := holdLock(t, g.pool,
		`UPDATE accounts SET muted_until = now() - interval '1 minute' WHERE id = $1`, g.waitee.AccountID)
	defer func() { _ = tx.Rollback(ctx) }()
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		done <- g.send(g.waitee.AccountID, http.MethodPost, "/api/accounts/me/reminder-mute", `{"unmute":true}`)
	}()
	waitForLock(t, g.pool, "Unmute")
	require.NoError(t, tx.Commit(ctx))

	rec := <-done
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.True(t, accountMute(t, g.q, g.waitee.AccountID).Valid, "the newer one is left")
	assert.Nil(t, jsonAt[*time.Time](t, rec.Body.Bytes(), "muted_until"))
}

// ── What is read ──────────────────────────────────────────────────────────────

// The table is told a seat is muted, and when its next reminder goes. The date
// itself reaches only its own player, beside their list of tables.
func TestMuteEveryTable_TheOthersNeverGetTheDate(t *testing.T) {
	h := newActivityHarness(t, 2)
	ctx := context.Background()
	waitee := h.tg.Players[0] // scene_setting focus player, per seedBase
	subscribeDevice(t, h.q, waitee.AccountID, "https://push.test/every")
	require.NoError(t, reconcileWaitees(ctx, h.q, h.tg.Game.ID, time.Now()))
	until := time.Now().Add(21 * 24 * time.Hour).Truncate(time.Second)
	muteAll(t, h.q, waitee.AccountID, until)

	got := h.activityFromState(1)[waitee.ID]
	assert.True(t, got.ReminderMuted)
	assert.Equal(t, model.ReminderMuted, got.Reminder)
	if assert.NotNil(t, got.ReminderDueAt) {
		assert.WithinDuration(t, until, *got.ReminderDueAt, time.Second)
	}
	for _, path := range []string{
		tablePath(h.tg.Game.ID, "state"),
		"/api/tables/" + itoa(h.tg.Game.ID),
		"/api/accounts/me/tables",
		"/api/accounts/me",
	} {
		rec := h.doBody(http.MethodGet, path, 1, "")
		require.Equal(t, http.StatusOK, rec.Code, path)
		assert.NotContains(t, rec.Body.String(), `muted_until":"`, path)
	}

	rec := h.doBody(http.MethodGet, "/api/accounts/me/tables", 0, "")
	require.Equal(t, http.StatusOK, rec.Code)
	mine := jsonAt[*time.Time](t, rec.Body.Bytes(), "muted_until")
	require.NotNil(t, mine)
	assert.True(t, until.Equal(*mine))
	assert.Contains(t, rec.Body.String(), `"reminder_muted_until":null`, "the table's own is apart")
}

func TestMuteEveryTable_PingsGetThrough(t *testing.T) {
	ps := newPingScene(t, 2)
	g := ps.ladder(t)
	muteAll(t, g.q, ps.tg.Players[1].AccountID, g.at("20 12:00"))
	ps.talk(t, 0, "you there? "+tokP(ps.pid(1)))
	g.exec(`UPDATE post_mentions SET created_at = $1`, g.at("13 09:00"))

	require.Equal(t, []string{"Mon 13 10:15"}, g.walk("13 10:15", "13 12:15"), "the ping, and no reminder")
	assert.Equal(t, new(1), g.sent.all()[0].payload.Badge, "a muted table still counts on the icon")
}

// ── Locks ─────────────────────────────────────────────────────────────────────

// holdLock locks a row in a transaction of its own, which the caller ends.
func holdLock(t *testing.T, pool *pgxpool.Pool, sql string, id int64) pgx.Tx {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	_, err = tx.Exec(ctx, sql, id)
	require.NoError(t, err)
	return tx
}

// waitForLock returns once a statement is waiting for a row lock.
func waitForLock(t *testing.T, pool *pgxpool.Pool, what string) {
	t.Helper()
	require.Eventually(t, func() bool {
		var waiting int
		err := pool.QueryRow(context.Background(), `SELECT count(*) FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiting)
		return err == nil && waiting > 0
	}, 5*time.Second, 10*time.Millisecond, "%s does not wait for the lock", what)
}

// Every statement that can lock several of an account's waits takes the account
// row first, and holds no seat and no wait while it waits for it.
func TestMuteLocks_TheAccountComesFirst(t *testing.T) {
	// Each arranges a wait and a mute, and returns the statement to run.
	cases := map[string]func(t *testing.T, g *ladderGame) func() error{
		"the check's claim": func(t *testing.T, g *ladderGame) func() error {
			slot := g.at("13 11:15")
			a := g.accounts(slot)[0]
			return func() error {
				advanceWaits(context.Background(), g.store, slog.Default(), a, a.waits, nil, false, slot)
				return nil
			}
		},
		"Unmute, or a move": func(t *testing.T, g *ladderGame) func() error {
			muteAll(t, g.q, g.waitee.AccountID, g.at("20 12:00"))
			read, seat := accountMute(t, g.q, g.waitee.AccountID), seatOf(t, g.q, g.waitee.ID)
			return func() error {
				_, err := endAccountMute(context.Background(), g.q, g.waitee.AccountID, read, seat, g.at("13 11:00"))
				return err
			}
		},
		// Its account value is stale, so it clears nothing on the account: only its
		// own lock makes it wait.
		"a move that read an older mute": func(t *testing.T, g *ladderGame) func() error {
			muteSeat(t, g.q, g.waitee.ID, g.at("20 12:00"))
			muteAll(t, g.q, g.waitee.AccountID, g.at("20 12:00"))
			read, seat := accountMute(t, g.q, g.waitee.AccountID), seatOf(t, g.q, g.waitee.ID)
			muteAll(t, g.q, g.waitee.AccountID, g.at("13 10:00"))
			return func() error {
				_, err := endAccountMute(context.Background(), g.q, g.waitee.AccountID, read, seat, g.at("13 11:00"))
				return err
			}
		},
		"Restart reminders": func(t *testing.T, g *ladderGame) func() error {
			g.exec(`UPDATE pending_notifications SET step = $2 WHERE player_id = $1`, g.waitee.ID, reminderSteps)
			return func() error {
				_, err := restartEndedReminders(context.Background(), g.q, g.waitee.ID, g.at("13 11:00"))
				return err
			}
		},
		"a ping's stamp": func(t *testing.T, g *ladderGame) func() error {
			return func() error {
				return g.q.StampPinged(context.Background(), dbgen.StampPingedParams{
					AccountID: g.waitee.AccountID, SentAt: slotTime(g.at("13 11:00")), PlayerIds: []int64{g.waitee.ID},
				})
			}
		},
	}
	for name, arrange := range cases {
		t.Run(name, func(t *testing.T) {
			g := newLadderGame(t)
			ctx := context.Background()
			g.tick(g.at("13 10:15"))
			run := arrange(t, g)
			before := g.row()
			tx := holdLock(t, g.pool, `SELECT 1 FROM accounts WHERE id = $1 FOR NO KEY UPDATE`, g.waitee.AccountID)
			defer func() { _ = tx.Rollback(ctx) }()

			done := make(chan error, 1)
			go func() { done <- run() }()
			waitForLock(t, g.pool, name)

			_, err := tx.Exec(ctx, `SELECT 1 FROM players WHERE id = $1 FOR NO KEY UPDATE NOWAIT`, g.waitee.ID)
			require.NoError(t, err, "it holds no seat while it waits for the account")
			_, err = tx.Exec(ctx,
				`SELECT 1 FROM pending_notifications WHERE player_id = $1 FOR UPDATE NOWAIT`, g.waitee.ID)
			require.NoError(t, err, "it holds no wait while it waits for the account")
			require.NoError(t, tx.Commit(ctx))
			require.NoError(t, <-done)
			assert.NotEqual(t, before, g.row(), "and then does its work")
		})
	}
}

// A ping's stamp locks each seat before its wait, the order EndSeatMute takes
// them in without the account row: turned round, the two can deadlock.
func TestMuteLocks_APingsStampTakesTheSeatFirst(t *testing.T) {
	g := newLadderGame(t)
	ctx := context.Background()
	g.tick(g.at("13 10:15"))
	tx := holdLock(t, g.pool, `SELECT 1 FROM players WHERE id = $1 FOR NO KEY UPDATE`, g.waitee.ID)
	defer func() { _ = tx.Rollback(ctx) }()

	done := make(chan error, 1)
	go func() {
		done <- g.q.StampPinged(ctx, dbgen.StampPingedParams{
			AccountID: g.waitee.AccountID, SentAt: slotTime(g.at("13 11:00")), PlayerIds: []int64{g.waitee.ID},
		})
	}()
	waitForLock(t, g.pool, "a ping's stamp")

	_, err := tx.Exec(ctx, `SELECT 1 FROM pending_notifications WHERE player_id = $1 FOR UPDATE NOWAIT`, g.waitee.ID)
	require.NoError(t, err, "it holds no wait while it waits for the seat")
	require.NoError(t, tx.Commit(ctx))
	require.NoError(t, <-done)
}

// What a statement judges is the row it locked, not the one it saw when it
// started: a mute that lands while it waits for the lock is the one it finds.
func TestMuteLocks_AMuteThatLandsDuringTheWaitIsSeen(t *testing.T) {
	const newMute = `UPDATE accounts SET muted_until = now() + interval '9 days' WHERE id = $1`
	t.Run("Unmute leaves it", func(t *testing.T) {
		g := newLadderGame(t)
		ctx := context.Background()
		g.tick(g.at("13 10:15"))
		muteAll(t, g.q, g.waitee.AccountID, g.at("20 12:00"))
		read, row := accountMute(t, g.q, g.waitee.AccountID), g.row()
		tx := holdLock(t, g.pool, newMute, g.waitee.AccountID)
		defer func() { _ = tx.Rollback(ctx) }()

		done := make(chan pgtype.Timestamptz, 1)
		go func() {
			left, err := endAccountMute(ctx, g.q, g.waitee.AccountID, read, nil, g.at("13 11:00"))
			assert.NoError(t, err)
			done <- left
		}()
		waitForLock(t, g.pool, "Unmute")
		require.NoError(t, tx.Commit(ctx))

		left := <-done
		assert.True(t, left.Valid)
		assert.Equal(t, left, accountMute(t, g.q, g.waitee.AccountID))
		assert.Equal(t, row, g.row())
	})

	t.Run("Restart is kept by it", func(t *testing.T) {
		g := newLadderGame(t)
		ctx := context.Background()
		g.endWait(g.waitee.ID, g.tg.Game.ID, time.Now().Add(-9*24*time.Hour))
		row := g.row()
		tx := holdLock(t, g.pool, newMute, g.waitee.AccountID)
		defer func() { _ = tx.Rollback(ctx) }()

		done := make(chan error, 1)
		go func() {
			_, err := restartEndedReminders(ctx, g.q, g.waitee.ID, time.Now())
			done <- err
		}()
		waitForLock(t, g.pool, "Restart")
		require.NoError(t, tx.Commit(ctx))

		require.NoError(t, <-done)
		assert.Equal(t, row, g.row())
	})
}

// The check's reconcile stamps an account's last move in a statement of its own,
// so it holds no wait while it waits for the account row.
func TestMuteLocks_ReconcileHoldsNoWaitWhileItStampsTheAccount(t *testing.T) {
	g := newLadderGame(t)
	ctx := context.Background()
	g.tick(g.at("13 10:15"))
	g.focus(g.tg, g.tg.Players[1])
	tx := holdLock(t, g.pool, `SELECT 1 FROM accounts WHERE id = $1 FOR NO KEY UPDATE`, g.waitee.AccountID)
	defer func() { _ = tx.Rollback(ctx) }()

	done := make(chan error, 1)
	go func() { done <- reconcileWaitees(ctx, g.q, g.tg.Game.ID, g.at("13 10:45")) }()
	waitForLock(t, g.pool, "the stamp")

	var waits int
	require.NoError(t, tx.QueryRow(ctx,
		`SELECT count(*) FROM pending_notifications WHERE player_id = $1`, g.waitee.ID).Scan(&waits))
	assert.Zero(t, waits, "the delete has committed")
	require.NoError(t, tx.Commit(ctx))
	require.NoError(t, <-done)
}
