//go:build integration

// handler/prologue_tile_rename_integration_test.go — migration 073 renames five
// Prologue tiles: three back to the printed book's wording, two on the owner's word. A tile is matched to its claim
// by name, so a game parked mid-prologue must keep its claimed tiles claimed
// after the rename. This runs the migration's own SQL over rows written under
// the old names and looks the claims up the way the server does.

package handler

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// tileRenames is migration 073: sheet, old name, new name.
var tileRenames = []struct{ sheet, old, new string }{
	{gamepkg.PrologueSheetTitles, "Visiting Royal", "The Visiting Royal"},
	{gamepkg.PrologueSheetTitles, "Favored Heir", "The Favored Heir"},
	{gamepkg.PrologueSheetHailingFrom, "Deep Inland", "Underground"},
	{gamepkg.PrologueSheetHailingFrom, "Somewhere Lush", "In the Woods"},
	{gamepkg.PrologueSheetHailingFrom, "The Frozen Land", "The Frozen Lands"},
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

func claimedNames(t *testing.T, q *dbgen.Queries, gameID int64) map[string]bool {
	t.Helper()
	claims, err := q.ListPrologueChoiceClaimsByGame(context.Background(), gameID)
	require.NoError(t, err)
	out := map[string]bool{}
	for _, c := range claims {
		out[c.SheetType+"::"+c.ChoiceName] = true
	}
	return out
}

// seedTwoProloguePlayers is seedProloguePlayer plus a second player with a
// main-character peer of their own.
func seedTwoProloguePlayers(
	t *testing.T, q *dbgen.Queries, label string,
) (game dbgen.Game, p1 dbgen.Player, mc1 dbgen.Asset, p2 dbgen.Player, mc2 dbgen.Asset) {
	t.Helper()
	ctx := context.Background()
	game, p1, mc1 = seedProloguePlayer(t, q, label)
	acct2, err := q.CreateAccount(
		ctx,
		dbgen.CreateAccountParams{Username: label + "-2-" + game.JoinCode, PasswordHash: "x"},
	)
	require.NoError(t, err)
	p2, err = q.CreatePlayer(
		ctx,
		dbgen.CreatePlayerParams{GameID: game.ID, DisplayName: "Second", AccountID: acct2.ID},
	)
	require.NoError(t, err)
	mc2, err = q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:          game.ID,
		OwnerID:         p2.ID,
		CreatorID:       p2.ID,
		AssetType:       model.AssetPeer,
		Name:            "A Peer",
		IsMainCharacter: true,
	})
	require.NoError(t, err)
	return game, p1, mc1, p2, mc2
}

// TestMigration073_RenamedTilesStayClaimed seeds claims and extra peers under
// the five old names, runs the up migration, and checks that every claim is
// found under its new name (and that a tile the migration does not name is
// untouched). It then runs the down migration and checks the reverse.
func TestMigration073_RenamedTilesStayClaimed(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	game, p1, mc1, p2, mc2 := seedTwoProloguePlayers(t, q, "tile-rename")

	// Five renamed tiles and one control that keeps its name ("A Place Far Away"
	// wraps at 360px with the book's "Somewhere", so it was left). Two players
	// have three turns each; this uses all six.
	picks := []struct {
		player dbgen.Player
		turn   int16
		sheet  string
		name   string
	}{
		{p1, 1, gamepkg.PrologueSheetTitles, "Favored Heir"},
		{p1, 2, gamepkg.PrologueSheetHailingFrom, "Deep Inland"},
		{p1, 3, gamepkg.PrologueSheetHailingFrom, "A Place Far Away"},
		{p2, 1, gamepkg.PrologueSheetTitles, "Visiting Royal"},
		{p2, 2, gamepkg.PrologueSheetHailingFrom, "The Frozen Land"},
		{p2, 3, gamepkg.PrologueSheetHailingFrom, "Somewhere Lush"},
	}
	for _, p := range picks {
		_, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
			GameID: game.ID, PlayerID: p.player.ID, TurnNumber: p.turn, SheetType: p.sheet, ChoiceName: p.name,
		})
		require.NoError(t, err)
	}
	_, err := q.InsertExtraPeer(
		ctx,
		dbgen.InsertExtraPeerParams{GameID: game.ID, PlayerID: p1.ID, TitleName: "Visiting Royal", AssetID: mc1.ID},
	)
	require.NoError(t, err)
	_, err = q.InsertExtraPeer(
		ctx,
		dbgen.InsertExtraPeerParams{GameID: game.ID, PlayerID: p2.ID, TitleName: "Favored Heir", AssetID: mc2.ID},
	)
	require.NoError(t, err)

	// Before: every claim sits under its old name.
	before := claimedNames(t, q, game.ID)
	for _, r := range tileRenames {
		assert.True(t, before[r.sheet+"::"+r.old], "seeded claim %s", r.old)
	}

	runMigrationFile(t, pool, "073_prologue_tile_names.up.sql")

	after := claimedNames(t, q, game.ID)
	for _, r := range tileRenames {
		assert.True(t, after[r.sheet+"::"+r.new], "%s should be claimed under its new name", r.new)
		assert.False(t, after[r.sheet+"::"+r.old], "%s should be gone", r.old)
		// The new name is a real tile on the live sheet and the old one is not: the
		// migration and game/prologue_sheets.go agree.
		assert.NotNil(t, gamepkg.FindPrologueChoice(r.sheet, r.new), "sheet has %s", r.new)
		assert.Nil(t, gamepkg.FindPrologueChoice(r.sheet, r.old), "sheet no longer has %s", r.old)
		claimed, err := q.PrologueChoiceClaimed(
			ctx,
			dbgen.PrologueChoiceClaimedParams{GameID: game.ID, SheetType: r.sheet, ChoiceName: r.new},
		)
		require.NoError(t, err)
		assert.True(t, claimed, "PrologueChoiceClaimed(%s)", r.new)
	}
	assert.True(t, after[gamepkg.PrologueSheetHailingFrom+"::A Place Far Away"], "an unrenamed tile is untouched")
	assert.Len(t, after, len(picks))

	for _, name := range []string{"The Visiting Royal", "The Favored Heir"} {
		taken, err := q.ExtraPeerTitleClaimed(ctx, dbgen.ExtraPeerTitleClaimedParams{GameID: game.ID, TitleName: name})
		require.NoError(t, err)
		assert.True(t, taken, "extra peer title %s", name)
	}

	runMigrationFile(t, pool, "073_prologue_tile_names.down.sql")

	reverted := claimedNames(t, q, game.ID)
	for _, r := range tileRenames {
		assert.True(t, reverted[r.sheet+"::"+r.old], "down restores %s", r.old)
		assert.False(t, reverted[r.sheet+"::"+r.new], "down removes %s", r.new)
	}
	for _, name := range []string{"Visiting Royal", "Favored Heir"} {
		taken, err := q.ExtraPeerTitleClaimed(ctx, dbgen.ExtraPeerTitleClaimedParams{GameID: game.ID, TitleName: name})
		require.NoError(t, err)
		assert.True(t, taken, "down restores the extra-peer title %s", name)
	}
}

// TestMigration073_LongAndShortNamesTogether is the collision case. The long
// names were tile names until commit 71d244d6 shortened them with no migration,
// so a game that was mid-prologue then can hold a row under the long name
// beside a later row under the short one. A bare UPDATE onto the long name
// would break the unique indexes and stop the server booting; the migration
// must run, leave both rows, and not rename the short one.
func TestMigration073_LongAndShortNamesTogether(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	game, p1, mc1, p2, mc2 := seedTwoProloguePlayers(t, q, "tile-collide")
	picks := []struct {
		player dbgen.Player
		turn   int16
		sheet  string
		name   string
	}{
		{p1, 1, gamepkg.PrologueSheetHailingFrom, "The Frozen Lands"}, // the orphan from before August
		{p2, 1, gamepkg.PrologueSheetHailingFrom, "The Frozen Land"},
		{p1, 2, gamepkg.PrologueSheetHailingFrom, "Underground"},
		{p2, 2, gamepkg.PrologueSheetHailingFrom, "Deep Inland"},
		{p1, 3, gamepkg.PrologueSheetTitles, "The Visiting Royal"},
		{p2, 3, gamepkg.PrologueSheetTitles, "Visiting Royal"},
	}
	for _, p := range picks {
		_, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
			GameID: game.ID, PlayerID: p.player.ID, TurnNumber: p.turn, SheetType: p.sheet, ChoiceName: p.name,
		})
		require.NoError(t, err)
	}
	_, err := q.InsertExtraPeer(
		ctx,
		dbgen.InsertExtraPeerParams{GameID: game.ID, PlayerID: p1.ID, TitleName: "The Visiting Royal", AssetID: mc1.ID},
	)
	require.NoError(t, err)
	_, err = q.InsertExtraPeer(
		ctx,
		dbgen.InsertExtraPeerParams{GameID: game.ID, PlayerID: p2.ID, TitleName: "Visiting Royal", AssetID: mc2.ID},
	)
	require.NoError(t, err)

	want := map[string]bool{}
	for _, p := range picks {
		want[p.sheet+"::"+p.name] = true
	}
	extraTitles := func() map[string]bool {
		peers, err := q.ListExtraPeersByGame(ctx, game.ID)
		require.NoError(t, err)
		out := map[string]bool{}
		for _, e := range peers {
			out[e.TitleName] = true
		}
		return out
	}

	// Favored Heir's pair and In the Woods' pair are in a second game: a player
	// has only three turns, and the first game uses all six.
	game2, q1, mcq1, q2, mcq2 := seedTwoProloguePlayers(t, q, "tile-collide-2")
	picks2 := []struct {
		player dbgen.Player
		turn   int16
		sheet  string
		name   string
	}{
		{q1, 1, gamepkg.PrologueSheetTitles, "The Favored Heir"},
		{q2, 1, gamepkg.PrologueSheetTitles, "Favored Heir"},
		{q1, 2, gamepkg.PrologueSheetHailingFrom, "In the Woods"},
		{q2, 2, gamepkg.PrologueSheetHailingFrom, "Somewhere Lush"},
	}
	want2 := map[string]bool{}
	for _, p := range picks2 {
		_, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
			GameID: game2.ID, PlayerID: p.player.ID, TurnNumber: p.turn, SheetType: p.sheet, ChoiceName: p.name,
		})
		require.NoError(t, err)
		want2[p.sheet+"::"+p.name] = true
	}
	_, err = q.InsertExtraPeer(
		ctx,
		dbgen.InsertExtraPeerParams{GameID: game2.ID, PlayerID: q1.ID, TitleName: "The Favored Heir", AssetID: mcq1.ID},
	)
	require.NoError(t, err)
	_, err = q.InsertExtraPeer(
		ctx,
		dbgen.InsertExtraPeerParams{GameID: game2.ID, PlayerID: q2.ID, TitleName: "Favored Heir", AssetID: mcq2.ID},
	)
	require.NoError(t, err)
	extraTitles2 := func() map[string]bool {
		peers, err := q.ListExtraPeersByGame(ctx, game2.ID)
		require.NoError(t, err)
		out := map[string]bool{}
		for _, e := range peers {
			out[e.TitleName] = true
		}
		return out
	}

	for _, step := range []string{"up", "down"} {
		runMigrationFile(t, pool, "073_prologue_tile_names."+step+".sql")
		assert.Equal(t, want, claimedNames(t, q, game.ID), "%s leaves both rows of each pair", step)
		assert.Equal(t, map[string]bool{"The Visiting Royal": true, "Visiting Royal": true}, extraTitles())
		assert.Equal(
			t,
			want2,
			claimedNames(t, q, game2.ID),
			"%s leaves both rows of the Favored Heir and Woods pairs",
			step,
		)
		assert.Equal(t, map[string]bool{"The Favored Heir": true, "Favored Heir": true}, extraTitles2())
	}
}

// TestMigration073_InlandNames covers the two ways an old Inland row can meet
// "Underground". In one game a live "Deep Inland" claim sits beside a pre-August
// "Somewhere Inland" orphan: the live claim takes the new name, because it is the
// one the player made, and the orphan stays. In another, a lone "Somewhere Inland"
// orphan takes the name. Down gives an Underground row back as "Deep Inland".
func TestMigration073_InlandNames(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	hailing := gamepkg.PrologueSheetHailingFrom
	seed := func(label string, names ...string) dbgen.Game {
		game, p1, _, p2, _ := seedTwoProloguePlayers(t, q, label)
		for i, name := range names {
			_, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
				GameID:     game.ID,
				PlayerID:   []dbgen.Player{p1, p2}[i].ID,
				TurnNumber: 1,
				SheetType:  hailing,
				ChoiceName: name,
			})
			require.NoError(t, err)
		}
		return game
	}
	both := seed("inland-both", "Deep Inland", "Somewhere Inland")
	orphan := seed("inland-orphan", "Somewhere Inland")

	runMigrationFile(t, pool, "073_prologue_tile_names.up.sql")
	assert.Equal(
		t,
		map[string]bool{hailing + "::Underground": true, hailing + "::Somewhere Inland": true},
		claimedNames(t, q, both.ID),
		"the live Deep Inland claim takes Underground; the orphan stays",
	)
	assert.Equal(
		t,
		map[string]bool{hailing + "::Underground": true},
		claimedNames(t, q, orphan.ID),
		"a lone Somewhere Inland orphan takes Underground",
	)

	runMigrationFile(t, pool, "073_prologue_tile_names.down.sql")
	assert.Equal(
		t,
		map[string]bool{hailing + "::Deep Inland": true, hailing + "::Somewhere Inland": true},
		claimedNames(t, q, both.ID),
	)
	assert.Equal(t, map[string]bool{hailing + "::Deep Inland": true}, claimedNames(t, q, orphan.ID))
}
