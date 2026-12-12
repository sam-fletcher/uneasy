//go:build integration

// handler/lobby_join_log_integration_test.go — a join to a lobby writes one
// lobby.joined log line, in the join's own transaction (owner, 2026-12-12: a join
// keeps a table alive, so it is a log line; see model.ArchiveAfterDays). The
// joiner's unread count follows the rule for what you write yourself.

package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// joinLobbyTest is a two-player table in the lobby with an empty feed, and the
// pool, store, query handle and a newcomer account to join it.
type joinLobbyTest struct {
	tg       testGame
	pool     *pgxpool.Pool
	store    *db.Store
	q        *dbgen.Queries
	newcomer dbgen.Account
}

func newJoinLobbyTest(t *testing.T) joinLobbyTest {
	t.Helper()
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := t.Context()

	tg := newTestGame(t, q, 2)
	_, err := pool.Exec(ctx, `DELETE FROM scene_posts WHERE game_id = $1`, tg.Game.ID)
	require.NoError(t, err)
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: tg.Game.ID, Phase: model.PhaseLobby,
	}))
	// The seed sits at row 1; a real lobby is at row 0, where logRow is nil and the
	// line is unanchored. Set it to the lobby's row so the test asserts what players see.
	_, err = pool.Exec(ctx, `UPDATE games SET current_row = 0 WHERE id = $1`, tg.Game.ID)
	require.NoError(t, err)

	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username: "joiner-" + randSuffix(), PasswordHash: "x",
	})
	require.NoError(t, err)
	return joinLobbyTest{tg: tg, pool: pool, store: db.NewStore(pool), q: q, newcomer: acct}
}

// join posts a join-code request as acct, the way the profile page's join form
// does, and returns the recorded response.
func (j joinLobbyTest) join(t *testing.T, acct dbgen.Account) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/tables/join",
		strings.NewReader(`{"join_code":"`+j.tg.Game.JoinCode+`"}`))
	return serveAs(t, j.q, acct.ID, JoinTable(j.store, hub.NewManager()), req)
}

// joinLine is one lobby.joined post as stored.
type joinLine struct {
	Body     string
	Severity int32
	Row      *int16
	Author   *int64
}

// joinLines returns the lobby.joined posts in the table's feed, oldest first.
func (j joinLobbyTest) joinLines(t *testing.T) []joinLine {
	t.Helper()
	rows, err := j.pool.Query(t.Context(),
		`SELECT body, severity, row_number, author_id FROM scene_posts
		 WHERE game_id = $1 AND system_code = 'lobby.joined' ORDER BY id`, j.tg.Game.ID)
	require.NoError(t, err)
	defer rows.Close()
	var lines []joinLine
	for rows.Next() {
		var l joinLine
		require.NoError(t, rows.Scan(&l.Body, &l.Severity, &l.Row, &l.Author))
		lines = append(lines, l)
	}
	require.NoError(t, rows.Err())
	return lines
}

// unreadFor is the unread count the profile card shows account acct for the table.
func (j joinLobbyTest) unreadFor(t *testing.T, acct dbgen.Account) int64 {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/accounts/me/tables", nil)
	w := serveAs(t, j.q, acct.ID, ListMyTables(j.store, hub.NewManager()), req)
	require.Equal(t, http.StatusOK, w.Code)
	var resp struct {
		Tables []struct {
			GameID      int64 `json:"game_id"`
			UnreadCount int64 `json:"unread_count"`
		} `json:"tables"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	for _, tbl := range resp.Tables {
		if tbl.GameID == j.tg.Game.ID {
			return tbl.UnreadCount
		}
	}
	require.FailNow(t, "the table is missing from the account's list")
	return 0
}

func TestJoinLobbyWritesOneLogLine(t *testing.T) {
	j := newJoinLobbyTest(t)

	rec := j.join(t, j.newcomer)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	lines := j.joinLines(t)
	require.Len(t, lines, 1, "one join writes exactly one lobby.joined line")
	line := lines[0]
	require.Equal(t, model.SeverityDefault, line.Severity, "a notable player action, not trace")
	require.Nil(t, line.Row, "lobby posts are unanchored")
	require.Nil(t, line.Author, "a system post has no author")

	seated, err := j.q.GetPlayerByAccountAndGame(t.Context(), dbgen.GetPlayerByAccountAndGameParams{
		AccountID: j.newcomer.ID, GameID: j.tg.Game.ID,
	})
	require.NoError(t, err)
	require.Contains(t, line.Body, "joined the table", "the line says what happened")
	require.Contains(t, line.Body, fmt.Sprintf("@@%d|", seated.ID),
		"the joiner's name is marked with their id, so the feed paints it in their colour")
}

func TestRepeatJoinWritesNoLogLine(t *testing.T) {
	j := newJoinLobbyTest(t)

	require.Equal(t, http.StatusCreated, j.join(t, j.newcomer).Code)
	require.Len(t, j.joinLines(t), 1)

	// A double tap, or a join link opened again: the already-seated short-circuit
	// answers 200 and must not post a second line.
	require.Equal(t, http.StatusOK, j.join(t, j.newcomer).Code)
	require.Equal(t, http.StatusOK, j.join(t, j.newcomer).Code)
	require.Len(t, j.joinLines(t), 1, "a repeat join posts nothing")
}

func TestRefusedJoinWritesNoLogLine(t *testing.T) {
	j := newJoinLobbyTest(t)
	require.NoError(t, j.q.SetGamePhase(t.Context(), dbgen.SetGamePhaseParams{
		ID: j.tg.Game.ID, Phase: model.PhasePrologue,
	}))

	rec := j.join(t, j.newcomer)
	require.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
	require.Empty(t, j.joinLines(t), "a refused join posts nothing")
}

// TestFailedJoinRollsBackItsLogLine forces the join's transaction to fail after
// its callback has run every write, the line included. The seat and the line
// must both be gone: the line is written inside the join's transaction, not after.
func TestFailedJoinRollsBackItsLogLine(t *testing.T) {
	j := newJoinLobbyTest(t)

	fail := func() error { return errors.New("forced rollback") }
	failTxAfterCallback.Store(&fail)
	t.Cleanup(func() { failTxAfterCallback.Store(nil) })

	rec := j.join(t, j.newcomer)
	require.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
	require.Empty(t, j.joinLines(t), "the rolled-back join leaves no line")

	_, err := j.q.GetPlayerByAccountAndGame(t.Context(), dbgen.GetPlayerByAccountAndGameParams{
		AccountID: j.newcomer.ID, GameID: j.tg.Game.ID,
	})
	require.Error(t, err, "the rolled-back join seats no one")
}

// TestJoinLineIsReadForTheJoiner pins the joiner's unread rule (owner, 2026-12-12:
// what you write yourself is never new to you; anything else unseen still shows).
// A joiner who was up to date, because the table had no post yet, starts with
// nothing unread. A joiner into a table with chat sees that chat and the join
// line as new, and the seat already there sees the join as new either way.
func TestJoinLineIsReadForTheJoiner(t *testing.T) {
	t.Run("a fresh lobby: the first joiner starts up to date", func(t *testing.T) {
		j := newJoinLobbyTest(t)
		facilitator, err := j.q.GetAccountByID(t.Context(), j.tg.Players[0].AccountID)
		require.NoError(t, err)

		require.Equal(t, http.StatusCreated, j.join(t, j.newcomer).Code)

		require.Zero(t, j.unreadFor(t, j.newcomer), "the joiner wrote the only post, so nothing is new to them")
		require.EqualValues(t, 1, j.unreadFor(t, facilitator), "the seated facilitator sees the join as new")
	})

	t.Run("a lobby with chat: the joiner sees the chat and their join as new", func(t *testing.T) {
		j := newJoinLobbyTest(t)
		facilitator, err := j.q.GetAccountByID(t.Context(), j.tg.Players[0].AccountID)
		require.NoError(t, err)
		// Chat posted before the join is unseen by the joiner: it must still show.
		_, err = j.q.CreatePlayerMessage(t.Context(), dbgen.CreatePlayerMessageParams{
			GameID: j.tg.Game.ID, AuthorID: &j.tg.Players[0].ID, Body: "hello, before you join",
		})
		require.NoError(t, err)

		require.Equal(t, http.StatusCreated, j.join(t, j.newcomer).Code)

		require.EqualValues(t, 2, j.unreadFor(t, j.newcomer), "the earlier chat and the join line both show as new")
		require.EqualValues(t, 1, j.unreadFor(t, facilitator), "the facilitator's own chat is theirs; the join is new")
	})
}
