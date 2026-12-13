//go:build integration

// handler/accounts_tables_archive_integration_test.go — which tables
// GET /api/accounts/me/tables calls archived (ListGamesWithActivity): not
// ended, and no log line or chat post for model.ArchiveAfterDays.

package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

func TestListMyTablesArchived(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := t.Context()

	type row struct {
		Archived bool `json:"archived"`
	}
	listed := func(t *testing.T, tg testGame) row {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/accounts/me/tables", nil)
		w := serveAs(t, q, tg.Players[0].AccountID, ListMyTables(store, hub.NewManager()), req)
		require.Equal(t, http.StatusOK, w.Code)
		var resp struct {
			Tables []row `json:"tables"`
		}
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
		require.Len(t, resp.Tables, 1)
		return resp.Tables[0]
	}

	// A table made `days` ago whose feed is empty.
	madeDaysAgo := func(t *testing.T, days int) testGame {
		t.Helper()
		tg := newTestGame(t, q, 2)
		_, err := pool.Exec(ctx, `DELETE FROM scene_posts WHERE game_id = $1`, tg.Game.ID)
		require.NoError(t, err)
		_, err = pool.Exec(ctx,
			`UPDATE games SET created_at = now() - make_interval(days => $2::int) WHERE id = $1`,
			tg.Game.ID, days)
		require.NoError(t, err)
		return tg
	}
	backdate := func(t *testing.T, post dbgen.ScenePost, days int) {
		t.Helper()
		_, err := pool.Exec(ctx,
			`UPDATE scene_posts SET created_at = now() - make_interval(days => $2::int) WHERE id = $1`,
			post.ID, days)
		require.NoError(t, err)
	}
	chat := func(t *testing.T, tg testGame) dbgen.ScenePost {
		t.Helper()
		p, err := q.CreatePlayerMessage(ctx, dbgen.CreatePlayerMessageParams{
			GameID: tg.Game.ID, AuthorID: &tg.Players[1].ID, Body: "hello",
		})
		require.NoError(t, err)
		return p
	}
	logLine := func(t *testing.T, tg testGame) dbgen.ScenePost {
		t.Helper()
		code := "plan.resolved.make"
		p, err := q.CreateSystemPost(ctx, dbgen.CreateSystemPostParams{
			GameID: tg.Game.ID, Body: "a thing happened", Severity: model.SeverityImportant, SystemCode: &code,
		})
		require.NoError(t, err)
		return p
	}

	t.Run("a last post 31 days ago is archived", func(t *testing.T) {
		tg := madeDaysAgo(t, 90)
		backdate(t, logLine(t, tg), 31)
		assert.True(t, listed(t, tg).Archived)
	})

	t.Run("a last post 29 days ago is not, however old the earlier ones", func(t *testing.T) {
		tg := madeDaysAgo(t, 90)
		backdate(t, chat(t, tg), 80)
		backdate(t, chat(t, tg), 29)

		assert.False(t, listed(t, tg).Archived)
	})

	t.Run("a lobby nobody has posted in goes by the day it was made", func(t *testing.T) {
		lobby := func(t *testing.T, days int) testGame {
			t.Helper()
			tg := madeDaysAgo(t, days)
			require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: tg.Game.ID, Phase: model.PhaseLobby}))
			return tg
		}

		assert.True(t, listed(t, lobby(t, 31)).Archived)
		assert.False(t, listed(t, lobby(t, 29)).Archived)
	})

	// The invite case behind the join log line (owner, 2026-12-12): a friend who
	// follows an old lobby link joins, and the join is a post, so the table is back
	// on the list rather than hidden in Archived.
	t.Run("a join keeps a lobby from archiving", func(t *testing.T) {
		tg := madeDaysAgo(t, 31)
		require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: tg.Game.ID, Phase: model.PhaseLobby}))
		require.True(t, listed(t, tg).Archived)

		newcomer, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
			Username: "joiner-" + randSuffix(), PasswordHash: "x",
		})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/tables/join",
			strings.NewReader(`{"join_code":"`+tg.Game.JoinCode+`"}`))
		w := serveAs(t, q, newcomer.ID, JoinTable(store, hub.NewManager()), req)
		require.Equal(t, http.StatusCreated, w.Code, w.Body.String())

		assert.False(t, listed(t, tg).Archived)
	})

	t.Run("an ended game is never archived", func(t *testing.T) {
		tg := madeDaysAgo(t, 90)
		backdate(t, logLine(t, tg), 60)
		require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: tg.Game.ID, Phase: model.PhaseEnded}))

		assert.False(t, listed(t, tg).Archived)
	})

	for name, post := range map[string]func(*testing.T, testGame) dbgen.ScenePost{
		"a new chat post": chat,
		"a new log line":  logLine,
	} {
		t.Run(name+" un-archives it", func(t *testing.T) {
			tg := madeDaysAgo(t, 90)
			backdate(t, chat(t, tg), 60)
			require.True(t, listed(t, tg).Archived)

			post(t, tg)
			assert.False(t, listed(t, tg).Archived)
		})
	}
}
