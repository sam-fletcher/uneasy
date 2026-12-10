//go:build integration

// handler/prologue_tile_ids_integration_test.go — migration 074 turns a Prologue
// claim's stored tile name into the tile's fixed ID, in place, and the claim
// endpoints read the ID.

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
)

// tileNamesAt074 is every tile's name when migration 074 was written, with its
// ID. It is a snapshot on purpose: the migration's SQL holds these names, so a
// later rename of a tile in Go must not change this table.
var tileNamesAt074 = []struct{ sheet, name, id string }{
	{gamepkg.PrologueSheetTitles, "The Monarch", "monarch"},
	{gamepkg.PrologueSheetTitles, "The Consort", "consort"},
	{gamepkg.PrologueSheetTitles, "The True Heir", "true_heir"},
	{gamepkg.PrologueSheetTitles, "The Favored Heir", "favored_heir"},
	{gamepkg.PrologueSheetTitles, "The Claimant", "claimant"},
	{gamepkg.PrologueSheetTitles, "The Paramour", "paramour"},
	{gamepkg.PrologueSheetTitles, "The Absolver", "absolver"},
	{gamepkg.PrologueSheetTitles, "The Heretic", "heretic"},
	{gamepkg.PrologueSheetTitles, "The Visiting Royal", "visiting_royal"},
	{gamepkg.PrologueSheetTitles, "The General", "general"},
	{gamepkg.PrologueSheetTitles, "The Lawyer", "lawyer"},
	{gamepkg.PrologueSheetTitles, "The Spymaster", "spymaster"},
	{gamepkg.PrologueSheetHailingFrom, "In the Capital", "capital"},
	{gamepkg.PrologueSheetHailingFrom, "By the Seaside", "seaside"},
	{gamepkg.PrologueSheetHailingFrom, "Near the Enemy", "near_enemy"},
	{gamepkg.PrologueSheetHailingFrom, "In the Woods", "woods"},
	{gamepkg.PrologueSheetHailingFrom, "In the Mountains", "mountains"},
	{gamepkg.PrologueSheetHailingFrom, "A Place Far Away", "far_away"},
	{gamepkg.PrologueSheetHailingFrom, "In the Desert", "desert"},
	{gamepkg.PrologueSheetHailingFrom, "Underground", "underground"},
	{gamepkg.PrologueSheetHailingFrom, "The Plains", "plains"},
	{gamepkg.PrologueSheetHailingFrom, "The River Delta", "river_delta"},
	{gamepkg.PrologueSheetHailingFrom, "The Frozen Lands", "frozen_lands"},
	{gamepkg.PrologueSheetHailingFrom, "Upon the Cliffs", "cliffs"},
	{gamepkg.PrologueSheetLawsRumors, "Selfish Law", "selfish_law"},
	{gamepkg.PrologueSheetLawsRumors, "Popular Law", "popular_law"},
	{gamepkg.PrologueSheetLawsRumors, "Righteous Law", "righteous_law"},
	{gamepkg.PrologueSheetLawsRumors, "Religious Law", "religious_law"},
	{gamepkg.PrologueSheetLawsRumors, "Useless Law", "useless_law"},
	{gamepkg.PrologueSheetLawsRumors, "Ancient Law", "ancient_law"},
	{gamepkg.PrologueSheetLawsRumors, "True Rumor", "true_rumor"},
	{gamepkg.PrologueSheetLawsRumors, "Flattering Rumor", "flattering_rumor"},
	{gamepkg.PrologueSheetLawsRumors, "Insulting Rumor", "insulting_rumor"},
	{gamepkg.PrologueSheetLawsRumors, "False Rumor", "false_rumor"},
	{gamepkg.PrologueSheetLawsRumors, "Old Rumor", "old_rumor"},
	{gamepkg.PrologueSheetLawsRumors, "Fresh Rumor", "fresh_rumor"},
}

// runMigrationFile runs one migration file's SQL on pool. It takes the pool
// because openTestDB empties every table, which would wipe the rows the test
// has just seeded.
func runMigrationFile(t *testing.T, pool *pgxpool.Pool, name string) {
	t.Helper()
	sqlText, err := os.ReadFile("../db/migrations/" + name)
	require.NoError(t, err)
	_, err = pool.Exec(context.Background(), string(sqlText))
	require.NoError(t, err, name)
}

// seedNPlayers makes a prologue game with n players (and a main character each).
func seedNPlayers(t *testing.T, q *dbgen.Queries, label string, n int) (dbgen.Game, []dbgen.Player, []dbgen.Asset) {
	t.Helper()
	ctx := context.Background()
	game, p, mc := seedProloguePlayer(t, q, label)
	players, mcs := []dbgen.Player{p}, []dbgen.Asset{mc}
	for i := 2; i <= n; i++ {
		acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
			Username: fmt.Sprintf("%s-%d-%s", label, i, game.JoinCode), PasswordHash: "x",
		})
		require.NoError(t, err)
		pl, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
			GameID: game.ID, DisplayName: fmt.Sprintf("Seat %d", i), AccountID: acct.ID,
		})
		require.NoError(t, err)
		a, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID: game.ID, OwnerID: pl.ID, CreatorID: pl.ID, AssetType: "peer", Name: "Peer", IsMainCharacter: true,
		})
		require.NoError(t, err)
		players, mcs = append(players, pl), append(mcs, a)
	}
	return game, players, mcs
}

// before074 puts the schema back to before the migration (the columns named
// choice_name and title_name again) and promises, on cleanup, to leave it
// migrated whatever the test did.
func before074(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	t.Cleanup(func() {
		var n int
		require.NoError(t, pool.QueryRow(context.Background(),
			`SELECT count(*) FROM information_schema.columns
			 WHERE table_name='prologue_choices' AND column_name='tile_id'`).Scan(&n))
		if n == 0 {
			runMigrationFile(t, pool, "074_prologue_tile_ids.up.sql")
		}
	})
	runMigrationFile(t, pool, "074_prologue_tile_ids.down.sql")
}

// oldChoice inserts a claim the way the pre-074 server did, by name in the
// choice_name column (only exists between before074 and the up migration), and
// returns the row's id.
func oldChoice(t *testing.T, pool *pgxpool.Pool, gameID, playerID int64, turn int, sheet, name string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, pool.QueryRow(context.Background(),
		`INSERT INTO prologue_choices (game_id, player_id, turn_number, sheet_type, choice_name)
		 VALUES ($1,$2,$3,$4,$5) RETURNING id`, gameID, playerID, turn, sheet, name).Scan(&id))
	return id
}

func oldExtra(t *testing.T, pool *pgxpool.Pool, gameID, playerID, assetID int64, title string) int64 {
	t.Helper()
	var id int64
	require.NoError(t, pool.QueryRow(context.Background(),
		`INSERT INTO prologue_extra_peers (game_id, player_id, title_name, asset_id) VALUES ($1,$2,$3,$4) RETURNING id`,
		gameID, playerID, title, assetID).Scan(&id))
	return id
}

// storedTile reads a row's tile text from table (after the up migration).
func storedTile(t *testing.T, pool *pgxpool.Pool, table string, id int64) string {
	t.Helper()
	var v string
	require.NoError(t, pool.QueryRow(context.Background(),
		fmt.Sprintf(`SELECT tile_id FROM %s WHERE id=$1`, table), id).Scan(&v))
	return v
}

// storedName reads a row's text from the old column (after the down migration).
func storedName(t *testing.T, pool *pgxpool.Pool, table, col string, id int64) string {
	t.Helper()
	var v string
	require.NoError(t, pool.QueryRow(context.Background(),
		fmt.Sprintf(`SELECT %s FROM %s WHERE id=$1`, col, table), id).Scan(&v))
	return v
}

// TestMigration074_EveryCurrentNameBecomesItsID seeds one claim under every
// tile's name, runs the migration, and checks each value became its ID; down
// puts the names back, and up again re-converts.
func TestMigration074_EveryCurrentNameBecomesItsID(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	before074(t, pool)

	var choiceRows []struct {
		rowID    int64
		name, id string
	}
	for _, sheet := range []string{
		gamepkg.PrologueSheetTitles, gamepkg.PrologueSheetHailingFrom, gamepkg.PrologueSheetLawsRumors,
	} {
		game, players, _ := seedNPlayers(t, q, "074-"+sheet, 4)
		i := 0
		for _, tile := range tileNamesAt074 {
			if tile.sheet != sheet {
				continue
			}
			rowID := oldChoice(t, pool, game.ID, players[i/3].ID, i%3+1, sheet, tile.name)
			choiceRows = append(choiceRows, struct {
				rowID    int64
				name, id string
			}{rowID, tile.name, tile.id})
			i++
		}
		require.Equal(t, 12, i, sheet)
	}
	xgame, xplayers, xmcs := seedNPlayers(t, q, "074-extra", 2)
	extraSpy := oldExtra(t, pool, xgame.ID, xplayers[0].ID, xmcs[0].ID, "The Spymaster")
	extraLawyer := oldExtra(t, pool, xgame.ID, xplayers[1].ID, xmcs[1].ID, "The Lawyer")

	check := func(step string) {
		for _, r := range choiceRows {
			assert.Equalf(t, r.id, storedTile(t, pool, "prologue_choices", r.rowID), "%s: %s", step, r.name)
			// The ID is a real tile on the live sheet, so the migration and
			// game/prologue_sheets.go agree about it.
			found := false
			for _, s := range gamepkg.PrologueSheets {
				found = found || gamepkg.FindPrologueChoiceByID(s.Type, r.id) != nil
			}
			assert.Truef(t, found, "%s: no tile %q on any sheet", step, r.id)
		}
		assert.Equal(t, "spymaster", storedTile(t, pool, "prologue_extra_peers", extraSpy), step)
		assert.Equal(t, "lawyer", storedTile(t, pool, "prologue_extra_peers", extraLawyer), step)
	}

	runMigrationFile(t, pool, "074_prologue_tile_ids.up.sql")
	check("up")

	runMigrationFile(t, pool, "074_prologue_tile_ids.down.sql")
	for _, r := range choiceRows {
		assert.Equalf(t, r.name, storedName(t, pool, "prologue_choices", "choice_name", r.rowID), "down: %s", r.id)
	}
	assert.Equal(t, "The Spymaster", storedName(t, pool, "prologue_extra_peers", "title_name", extraSpy))
	assert.Equal(t, "The Lawyer", storedName(t, pool, "prologue_extra_peers", "title_name", extraLawyer))

	runMigrationFile(t, pool, "074_prologue_tile_ids.up.sql")
	check("up again")
}

// TestMigration074_OldNames covers rows 073's guards left under pre-August
// names: such a row takes its ID only where its game has no row with that ID
// yet; otherwise, and when the text matches no tile at all, it keeps its old
// text (unmatched and invisible, as before). Nothing is deleted, and the unique
// constraint must not trip on any of it.
func TestMigration074_OldNames(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	before074(t, pool)
	hf := gamepkg.PrologueSheetHailingFrom
	ti := gamepkg.PrologueSheetTitles

	type pick struct{ sheet, name, want string }
	// Each game's claims, in turn order for seats 1 and 2; want is the stored
	// value after the migration ("" means unchanged, i.e. want the old name).
	games := map[string][]pick{
		"beside":   {{hf, "Underground", "underground"}, {hf, "Somewhere Inland", ""}},
		"lone":     {{hf, "Somewhere Inland", "underground"}},
		"bothold":  {{hf, "Deep Inland", "underground"}, {hf, "Somewhere Inland", ""}},
		"frozen":   {{hf, "The Frozen Lands", "frozen_lands"}, {hf, "The Frozen Land", ""}},
		"lush":     {{hf, "Somewhere Lush", "woods"}},
		"royal":    {{ti, "The Visiting Royal", "visiting_royal"}, {ti, "Visiting Royal", ""}},
		"heir":     {{ti, "Favored Heir", "favored_heir"}},
		"unknown":  {{hf, "Nowhere At All", ""}},
		"othercap": {{hf, "Deep Inland", "underground"}},
	}
	rows := map[int64]pick{}
	for label, picks := range games {
		game, players, _ := seedNPlayers(t, q, "074-"+label, 2)
		for i, p := range picks {
			rows[oldChoice(t, pool, game.ID, players[i].ID, 1, p.sheet, p.name)] = p
		}
	}
	// Extra peers follow the same rule.
	xgame, xp, xm := seedNPlayers(t, q, "074-xextra", 2)
	xrows := map[int64]pick{
		oldExtra(t, pool, xgame.ID, xp[0].ID, xm[0].ID, "The Visiting Royal"): {
			ti,
			"The Visiting Royal",
			"visiting_royal",
		},
		oldExtra(t, pool, xgame.ID, xp[1].ID, xm[1].ID, "Visiting Royal"): {ti, "Visiting Royal", ""},
	}
	x2, xp2, xm2 := seedNPlayers(t, q, "074-xextra2", 1)
	xrows[oldExtra(t, pool, x2.ID, xp2[0].ID, xm2[0].ID, "Favored Heir")] = pick{ti, "Favored Heir", "favored_heir"}

	runMigrationFile(t, pool, "074_prologue_tile_ids.up.sql")

	want := func(p pick) string {
		if p.want == "" {
			return p.name
		}
		return p.want
	}
	for id, p := range rows {
		assert.Equalf(t, want(p), storedTile(t, pool, "prologue_choices", id), "%s on %s", p.name, p.sheet)
	}
	for id, p := range xrows {
		assert.Equalf(t, want(p), storedTile(t, pool, "prologue_extra_peers", id), "extra peer %s", p.name)
	}
	var n int
	require.NoError(t, pool.QueryRow(context.Background(), `SELECT count(*) FROM prologue_choices`).Scan(&n))
	assert.Equal(t, len(rows), n, "nothing is deleted")

	// The unique constraints carried over (renamed with their columns): one
	// claim per tile per game is still enforced.
	game, players, _ := seedNPlayers(t, q, "074-unique", 2)
	_, err := q.CreatePrologueChoice(context.Background(), dbgen.CreatePrologueChoiceParams{
		GameID: game.ID, PlayerID: players[0].ID, TurnNumber: 1, SheetType: hf, TileID: "seaside",
	})
	require.NoError(t, err)
	_, err = q.CreatePrologueChoice(context.Background(), dbgen.CreatePrologueChoiceParams{
		GameID: game.ID, PlayerID: players[1].ID, TurnNumber: 1, SheetType: hf, TileID: "seaside",
	})
	require.Error(t, err, "one claim per tile per game")
	var names []string
	rs, err := pool.Query(context.Background(), `SELECT conname FROM pg_constraint
		WHERE conname IN ('prologue_choices_game_id_sheet_type_tile_id_key','prologue_extra_peers_game_id_tile_id_key')`)
	require.NoError(t, err)
	for rs.Next() {
		var nm string
		require.NoError(t, rs.Scan(&nm))
		names = append(names, nm)
	}
	rs.Close()
	assert.Len(t, names, 2, "the constraints are named for the new columns")

	// Down then up again over this data runs clean and lands on the same values.
	runMigrationFile(t, pool, "074_prologue_tile_ids.down.sql")
	runMigrationFile(t, pool, "074_prologue_tile_ids.up.sql")
	for id, p := range rows {
		assert.Equalf(t, want(p), storedTile(t, pool, "prologue_choices", id), "after down/up: %s", p.name)
	}

	// Down is guarded like up: a row that holds a tile's name as text (nothing in
	// the app writes one) beside the row holding its ID must not trip the unique
	// constraint when the ID turns back into the name; the ID row is skipped.
	g2, pl2, _ := seedNPlayers(t, q, "074-down-guard", 2)
	byID, err := q.CreatePrologueChoice(context.Background(), dbgen.CreatePrologueChoiceParams{
		GameID: g2.ID, PlayerID: pl2[0].ID, TurnNumber: 1, SheetType: ti, TileID: "monarch",
	})
	require.NoError(t, err)
	byText, err := q.CreatePrologueChoice(context.Background(), dbgen.CreatePrologueChoiceParams{
		GameID: g2.ID, PlayerID: pl2[1].ID, TurnNumber: 1, SheetType: ti, TileID: "The Monarch",
	})
	require.NoError(t, err)
	runMigrationFile(t, pool, "074_prologue_tile_ids.down.sql")
	assert.Equal(t, "monarch", storedName(t, pool, "prologue_choices", "choice_name", byID.ID))
	assert.Equal(t, "The Monarch", storedName(t, pool, "prologue_choices", "choice_name", byText.ID))
	_, err = pool.Exec(context.Background(), `DELETE FROM prologue_choices WHERE game_id = $1`, g2.ID)
	require.NoError(t, err)
}

// getAs GETs path as actor through router.
func getAs(
	t *testing.T,
	q *dbgen.Queries,
	router http.Handler,
	path string,
	actor dbgen.Player,
) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: sessionCookie(t, q, actor)})
	rr := httptest.NewRecorder()
	router.ServeHTTP(rr, req)
	return rr
}

// claimRouter serves the claim, extra-peer and read endpoints.
func claimRouter(store *db.Store, manager *hub.Manager) http.Handler {
	router := chi.NewRouter()
	router.Use(appMiddleware.EnsureSession(store.Q))
	router.Post("/api/tables/{id}/prologue/choose", ChoosePrologue(store, manager))
	router.Post("/api/tables/{id}/prologue/extra-peer", CreateExtraPeer(store, manager))
	router.Get("/api/tables/{id}/prologue/sheets", GetPrologueSheets(store))
	router.Get("/api/tables/{id}/prologue/ranking-state", GetPrologueRankingState(store))
	return router
}

func chooseBody(extra map[string]any) map[string]any {
	b := map[string]any{
		"asset_text":       "The Place",
		"asset_marginalia": []string{"A mark"},
		"card_assets": []map[string]string{
			{"suit": "H", "value": "J", "text": "One"}, {"suit": "H", "value": "A", "text": "Two"},
		},
	}
	maps.Copy(b, extra)
	// Every card these tests claim is fresh, so its picker showed a make.
	if _, ok := b["expected_outcomes"]; !ok {
		var expected []map[string]string
		for _, c := range b["card_assets"].([]map[string]string) {
			expected = append(expected, map[string]string{"suit": c["suit"], "value": c["value"], "outcome": "make"})
		}
		b["expected_outcomes"] = expected
	}
	return b
}

// TestClaim_ByTileID: the claim endpoint reads tile_id, refuses a tile that is
// taken, an unknown one, and a request with no tile_id (a tab still on the old
// client sends choice_name); the reply carries only the ID.
func TestClaim_ByTileID(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	game, players, _ := seedNPlayers(t, q, "claim-id", 2)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(game.ID)
	router := claimRouter(store, manager)
	path := fmt.Sprintf("/api/tables/%d/prologue/choose", game.ID)
	hf := gamepkg.PrologueSheetHailingFrom

	rec := postJSON(t, q, router, path, players[0], chooseBody(map[string]any{
		"sheet_type": hf, "tile_id": "seaside",
	}))
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"tile_id":"seaside"`)
	assert.NotContains(t, rec.Body.String(), "choice_name")
	var stored string
	require.NoError(t, pool.QueryRow(context.Background(),
		`SELECT tile_id FROM prologue_choices WHERE game_id=$1`, game.ID).Scan(&stored))
	assert.Equal(t, "seaside", stored)

	// Seat 2's turn: the same tile is taken; an unknown one and a request with
	// only the old choice_name field are 400s with their own messages.
	rec = postJSON(t, q, router, path, players[1], chooseBody(map[string]any{"sheet_type": hf, "tile_id": "seaside"}))
	assert.Equal(t, http.StatusConflict, rec.Code, "body: %s", rec.Body.String())
	assert.Contains(t, rec.Body.String(), "already been claimed")

	rec = postJSON(
		t,
		q,
		router,
		path,
		players[1],
		chooseBody(map[string]any{"sheet_type": hf, "tile_id": "no_such_tile"}),
	)
	assert.Equal(t, http.StatusBadRequest, rec.Code, "body: %s", rec.Body.String())
	assert.Contains(t, rec.Body.String(), "no such prologue choice")

	rec = postJSON(t, q, router, path, players[1], chooseBody(map[string]any{
		"sheet_type": hf, "choice_name": "In the Woods",
	}))
	assert.Equal(t, http.StatusBadRequest, rec.Code, "body: %s", rec.Body.String())
	assert.Contains(t, rec.Body.String(), "tile_id is required")

	// An ID from another sheet is not a tile on this one.
	rec = postJSON(t, q, router, path, players[1], chooseBody(map[string]any{
		"sheet_type": gamepkg.PrologueSheetTitles, "tile_id": "seaside", "marginalia_text": "x",
	}))
	assert.Equal(t, http.StatusBadRequest, rec.Code, "body: %s", rec.Body.String())

	// A different tile, by ID alone.
	rec = postJSON(t, q, router, path, players[1], chooseBody(map[string]any{
		"sheet_type": hf, "tile_id": "woods",
		"card_assets": []map[string]string{
			{"suit": "D", "value": "A", "text": "Three"}, {"suit": "D", "value": "Q", "text": "Four"},
		},
	}))
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())

	claims, err := q.ListPrologueChoiceClaimsByGame(context.Background(), game.ID)
	require.NoError(t, err)
	require.Len(t, claims, 2)
	assert.ElementsMatch(t, []string{"seaside", "woods"}, []string{claims[0].TileID, claims[1].TileID})
}

// TestClaim_LawOrRumorFollowsTheKind: whether a laws_rumors tile writes a law or
// a rumor is read off its Kind, not its name or ID.
func TestClaim_LawOrRumorFollowsTheKind(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	game, players, _ := seedNPlayers(t, q, "claim-law", 2)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(game.ID)
	router := claimRouter(store, manager)
	path := fmt.Sprintf("/api/tables/%d/prologue/choose", game.ID)

	rec := postJSON(t, q, router, path, players[0], chooseBody(map[string]any{
		"sheet_type": gamepkg.PrologueSheetLawsRumors, "tile_id": "ancient_law", "law_or_rumor_text": "No dogs.",
		"card_assets": []map[string]string{
			{"suit": "H", "value": "J", "text": "One"}, {"suit": "C", "value": "A", "text": "Two"},
		},
	}))
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
	rec = postJSON(t, q, router, path, players[1], chooseBody(map[string]any{
		"sheet_type": gamepkg.PrologueSheetLawsRumors, "tile_id": "old_rumor", "law_or_rumor_text": "Dogs talk.",
		"card_assets": []map[string]string{
			{"suit": "C", "value": "J", "text": "One"}, {"suit": "S", "value": "Q", "text": "Two"},
		},
	}))
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())

	laws, err := q.ListLaws(context.Background(), game.ID)
	require.NoError(t, err)
	rumors, err := q.ListRumors(context.Background(), game.ID)
	require.NoError(t, err)
	assert.Len(t, laws, 1)
	assert.Len(t, rumors, 1)
}

// TestExtraPeer_ByTileID: the extra-peer endpoint reads tile_id; the list the
// client reads carries only the ID; a title taken in the choosing phase is taken
// for extra peers too; a request with no tile_id is a 400.
func TestExtraPeer_ByTileID(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	moveGameToClosing(t, q, tg.Game.ID)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(tg.Game.ID)
	router := claimRouter(store, manager)
	path := extraPeerPath(tg.Game.ID)

	rec := postJSON(t, q, router, path, tg.Players[0], map[string]any{
		"tile_id": "spymaster", "peer_text": "A quiet informant",
	})
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())
	rec = postJSON(t, q, router, path, tg.Players[1], map[string]any{
		"tile_id": "spymaster", "peer_text": "A loud informant",
	})
	assert.Equalf(t, http.StatusConflict, rec.Code, "the same title is taken; body: %s", rec.Body.String())
	rec = postJSON(t, q, router, path, tg.Players[1], map[string]any{
		"title_name": "The Lawyer", "peer_text": "A learned friend",
	})
	assert.Equalf(t, http.StatusBadRequest, rec.Code, "body: %s", rec.Body.String())
	assert.Contains(t, rec.Body.String(), "tile_id is required")
	rec = postJSON(t, q, router, path, tg.Players[1], map[string]any{
		"tile_id": "lawyer", "peer_text": "A learned friend",
	})
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())

	rr := getAs(t, q, router, fmt.Sprintf("/api/tables/%d/prologue/ranking-state", tg.Game.ID), tg.Players[0])
	require.Equalf(t, http.StatusOK, rr.Code, "body: %s", rr.Body.String())
	assert.Contains(t, rr.Body.String(), `"tile_id":"spymaster"`)
	assert.Contains(t, rr.Body.String(), `"tile_id":"lawyer"`)
	assert.NotContains(t, rr.Body.String(), "title_name")

	_, err := q.CreatePrologueChoice(context.Background(), dbgen.CreatePrologueChoiceParams{
		GameID: tg.Game.ID, PlayerID: tg.Players[2].ID, TurnNumber: 1,
		SheetType: gamepkg.PrologueSheetTitles, TileID: "general",
	})
	require.NoError(t, err)
	rec = postJSON(t, q, router, path, tg.Players[2], map[string]any{
		"tile_id": "general", "peer_text": "A drillmaster",
	})
	assert.Equalf(t, http.StatusConflict, rec.Code, "body: %s", rec.Body.String())
}

// TestClaim_SurvivesRenamingTheTile is the point of the IDs, end to end: a claim
// is stored, the tile is then renamed and given new cards (in the live sheet
// the handlers read, restored afterwards), and the sheets endpoint still sends
// the claim against the same tile. A rename needs no migration.
func TestClaim_SurvivesRenamingTheTile(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	game, players, _ := seedNPlayers(t, q, "claim-rename", 2)
	store := db.NewStore(pool)
	manager := hub.NewManager()
	manager.GetOrCreate(game.ID)
	router := claimRouter(store, manager)
	hf := gamepkg.PrologueSheetHailingFrom

	rec := postJSON(t, q, router, fmt.Sprintf("/api/tables/%d/prologue/choose", game.ID), players[0],
		chooseBody(map[string]any{"sheet_type": hf, "tile_id": "seaside"}))
	require.Equalf(t, http.StatusOK, rec.Code, "body: %s", rec.Body.String())

	// Rename the tile and change its cards: the sheet slice is shared with the
	// package's own copy, which is what the handlers read.
	var tile *gamepkg.PrologueChoice
	for si := range gamepkg.PrologueSheets {
		if gamepkg.PrologueSheets[si].Type != hf {
			continue
		}
		for i := range gamepkg.PrologueSheets[si].Choices {
			if gamepkg.PrologueSheets[si].Choices[i].ID == "seaside" {
				tile = &gamepkg.PrologueSheets[si].Choices[i]
			}
		}
	}
	require.NotNil(t, tile)
	orig := *tile
	t.Cleanup(func() { *tile = orig })
	tile.Name = "On the Shore"
	tile.Cards = [2]gamepkg.Card{{Suit: gamepkg.SuitSpades, Value: "2"}, {Suit: gamepkg.SuitClubs, Value: "3"}}

	rr := getAs(t, q, router, fmt.Sprintf("/api/tables/%d/prologue/sheets", game.ID), players[1])
	require.Equalf(t, http.StatusOK, rr.Code, "body: %s", rr.Body.String())
	var out struct {
		Sheets []struct {
			Type    string `json:"type"`
			Choices []struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"choices"`
		} `json:"sheets"`
		Claims []struct {
			SheetType string `json:"sheet_type"`
			TileID    string `json:"tile_id"`
		} `json:"claims"`
	}
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	require.Len(t, out.Claims, 1)
	claim := out.Claims[0]
	assert.Equal(t, "seaside", claim.TileID)

	// What the client does: find the tile the claim names, by ID, on the sheet.
	found := ""
	for _, s := range out.Sheets {
		if s.Type != claim.SheetType {
			continue
		}
		for i := range s.Choices {
			if s.Choices[i].ID == claim.TileID {
				found = s.Choices[i].Name
			}
		}
	}
	assert.Equal(t, "On the Shore", found, "the claim still points at a tile on the sheet, under its new name")

	// And the server still refuses a second claim of it.
	rec = postJSON(t, q, router, fmt.Sprintf("/api/tables/%d/prologue/choose", game.ID), players[1],
		chooseBody(map[string]any{"sheet_type": hf, "tile_id": "seaside"}))
	assert.Equal(t, http.StatusConflict, rec.Code, "body: %s", rec.Body.String())
}
