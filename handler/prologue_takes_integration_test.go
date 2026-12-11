//go:build integration

// handler/prologue_takes_integration_test.go — what a player scores each time an asset is taken
// from them (RULINGS, "Points replace the ANY bidding", 2026-12-11). Each take is kept as a row
// (prologue_takes) because a card's own row keeps only its latest move. The rule itself is pinned by
// the case table in game/prologue_points_test.go; these check what feeds it: the claim writes the row,
// the standing the clients read counts it, a game already in its rounds gets its earlier takes back from
// the log, and a no-asset slot stored under the old values is converted by the migrations (078, 079).

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// A take chain through the real route: alice makes the card and carol another that sits on the same
// tile; bob's tile takes both in round 2, then alice's takes the card back from bob in round 3, so the
// card has changed hands twice. The points the server ranks with count all three takes, the values
// file's takenFrom for the player each was taken from (alice, carol, then bob), and the standing the
// table's page reads is those points: the reply and the read carry no rows of takes at all.
func TestTakes_AChainScoresForEveryPlayerTakenFrom(t *testing.T) {
	card, a1, _, b1, b2 := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 3)
	alice, bob := h.players[0], h.players[1]

	h.roundOne(a1)                // round 1: alice makes the card; carol's tile makes the other one
	res := h.claimReq(req(1, b1)) // round 2: bob takes both
	require.Equal(t, http.StatusOK, res.code, res.body)
	carol := h.players[2]
	var reply map[string]json.RawMessage
	require.NoError(t, json.Unmarshal([]byte(res.body), &reply))
	assert.NotContains(t, reply, "takes", "the client computes nothing from takes any more: the standing is the reply")
	assert.NotContains(t, reply, "slot_anys")

	h.expectOK(req(2, h.unclaimedHailingTile()))
	h.expectOK(req(0, h.unclaimedHailingTile())) // round 2 done
	require.Equal(t, bob.ID, h.assetOwner(card))
	h.expectOK(req(0, b2)) // round 3: alice takes it back from bob
	require.Equal(t, alice.ID, h.assetOwner(card))

	facts, err := loadPointsFacts(context.Background(), h.q, h.game.ID)
	require.NoError(t, err)
	require.Equal(t, []gamepkg.PointsTake{{FromID: alice.ID}, {FromID: carol.ID}, {FromID: bob.ID}}, facts.Takes)
	with := gamepkg.TrackPoints(facts)
	facts.Takes = nil
	without := gamepkg.TrackPoints(facts)
	for _, track := range gamepkg.PointsTracks {
		for _, p := range []dbgen.Player{alice, carol, bob} {
			assert.Equal(
				t,
				without[p.ID][track]+gamepkg.Values.TakenFrom,
				with[p.ID][track],
				"player %d lost one asset, so the takenFrom value on %s: bob's loss counts too, though alice took it back",
				p.ID,
				track,
			)
		}
	}

	// What the page reads: the totals that include them, and no rows of takes.
	rr := getAs(t, h.q, h.router, fmt.Sprintf("/api/tables/%d/prologue/cards", h.game.ID), h.players[2])
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var read map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &read))
	assert.NotContains(t, read, "takes")
	assert.NotContains(t, read, "slot_anys")
	var standing model.PrologueStanding
	require.NoError(t, json.Unmarshal(read["standing"], &standing))
	for _, tot := range standing.Totals {
		assert.Equal(t, with[tot.PlayerID]["power"], tot.Power, "player %d", tot.PlayerID)
		assert.Equal(t, with[tot.PlayerID]["knowledge"], tot.Knowledge, "player %d", tot.PlayerID)
		assert.Equal(t, with[tot.PlayerID]["esteem"], tot.Esteem, "player %d", tot.PlayerID)
	}
}

// logTake posts the line a take makes ("asset.taken", no row number in the Prologue), as the claim did
// before takes were kept as rows.
func logTake(t *testing.T, q *dbgen.Queries, gameID, from, taker int64, row *int16) {
	t.Helper()
	code := "asset.taken"
	raw, err := json.Marshal(map[string]any{"asset_id": 1, "old_owner_id": from, "new_owner_id": taker})
	require.NoError(t, err)
	_, err = q.CreateSystemPost(context.Background(), dbgen.CreateSystemPostParams{
		GameID: gameID, Body: "x took y from z", RowNumber: row, Severity: model.SeverityDefault,
		SystemCode: &code, SystemData: raw,
	})
	require.NoError(t, err)
}

// inSchemaBefore runs fn in a transaction with the schema taken back by the given migrations' down
// files, newest first (a game's tables hold whatever the test then inserts), hands fn the up files in the
// order they apply again, and rolls everything back.
func inSchemaBefore(
	t *testing.T,
	pool *pgxpool.Pool,
	names []string,
	fn func(tx pgx.Tx, q *dbgen.Queries, ups []string),
) {
	t.Helper()
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	ups := make([]string, len(names))
	for i, name := range names {
		down, err := os.ReadFile("../db/migrations/" + name + ".down.sql")
		require.NoError(t, err)
		up, err := os.ReadFile("../db/migrations/" + name + ".up.sql")
		require.NoError(t, err)
		_, err = tx.Exec(ctx, string(down))
		require.NoError(t, err, "taking back %s", name)
		ups[len(names)-1-i] = string(up)
	}
	fn(tx, dbgen.New(tx), ups)
}

func applyAll(t *testing.T, tx pgx.Tx, ups []string) {
	t.Helper()
	for _, up := range ups {
		_, err := tx.Exec(context.Background(), up)
		require.NoError(t, err)
	}
}

// A game already in its rounds when this deploys has takes the table does not have. Migration 078 fills
// them in once from the log: every take posted an asset.taken line whose data names both players and, in
// the Prologue, no row number, so a chain keeps every link (the card's own row would have kept one). The
// log holds a chain b to a to c, then a take from c, a take on a Main Event row, a take in a game past
// the Prologue and a take by a player of another game, and only the first three are Prologue takes.
func TestMigration078_BackfillsTakesFromTheLog(t *testing.T) {
	pool := openTestDB(t)
	ctx := context.Background()
	g := newTestGame(t, dbgen.New(pool), 3)
	parkAtRankingStep(t, dbgen.New(pool), g.Game.ID, "")
	later := newTestGame(t, dbgen.New(pool), 2)
	require.NoError(
		t,
		dbgen.New(pool).SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: later.Game.ID, Phase: model.PhaseMainEvent}),
	)
	a, b, c := g.Players[0].ID, g.Players[1].ID, g.Players[2].ID

	inSchemaBefore(t, pool, []string{"079_prologue_slot_kind", "078_prologue_takes"},
		func(tx pgx.Tx, q *dbgen.Queries, ups []string) {
			logTake(t, q, g.Game.ID, b, a, nil) // b lost it to a ...
			logTake(t, q, g.Game.ID, a, c, nil) // ... and a lost it to c
			logTake(t, q, g.Game.ID, c, b, nil) // and c lost one to b
			row := int16(3)
			logTake(t, q, g.Game.ID, a, b, &row)                                        // a Main Event take
			logTake(t, q, later.Game.ID, later.Players[0].ID, later.Players[1].ID, nil) // a game past the Prologue
			logTake(t, q, g.Game.ID, a, later.Players[0].ID, nil)                       // a player of another game

			applyAll(t, tx, ups)
			rows, err := tx.Query(ctx, `SELECT from_player_id, taker_id FROM prologue_takes ORDER BY id`)
			require.NoError(t, err)
			var got [][2]int64
			for rows.Next() {
				var from, taker int64
				require.NoError(t, rows.Scan(&from, &taker))
				got = append(got, [2]int64{from, taker})
			}
			rows.Close()
			require.NoError(t, rows.Err())
			assert.Equal(t, [][2]int64{{b, a}, {a, c}, {c, b}}, got,
				"both losers of the chain get a row, in the order the takes were made, and nothing else does")
		})
}

// A no-asset slot stored before the cost per asset went holds 11 or 3. Migration 078 converts every such
// row to 16 or 8 and migration 079 then stores the kind, moved or held, so a game already in the Prologue
// scores under the values file and the table refuses anything else. The test takes the schema back to
// before 078 inside a transaction, stores one row of each old kind, applies both up files and reads the
// rows; the transaction is rolled back.
func TestMigrations078And079_ConvertStoredSlotScoresToKinds(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	g := newTestGame(t, q, 2)
	a := g.Players[0].ID

	inSchemaBefore(t, pool, []string{"079_prologue_slot_kind", "078_prologue_takes"},
		func(tx pgx.Tx, _ *dbgen.Queries, ups []string) {
			ctx := context.Background()
			insert := `INSERT INTO prologue_slot_anys (game_id, player_id, round, sheet_type, tile_id, card_suit, card_value, points)
				VALUES ($1, $2, 1, 'titles', $3, 'C', 'K', $4)`
			for i, points := range []int{11, 3, 11} {
				_, err := tx.Exec(ctx, insert, g.Game.ID, a, fmt.Sprintf("t%d", i), points)
				require.NoError(t, err, "the old CHECK accepts %d", points)
			}
			_, err := tx.Exec(ctx, insert, g.Game.ID, a, "no-score", nil) // a row from before the score was kept
			require.NoError(t, err)

			applyAll(t, tx, ups)
			assert.Equal(t, map[string]*string{
				"t0": new(gamepkg.SlotKindMoved), "t1": new(gamepkg.SlotKindHeld), "t2": new(gamepkg.SlotKindMoved),
				"no-score": nil,
			}, storedKinds(t, tx, g.Game.ID), "11 was a moved card and 3 a held one; a row with no score has no kind")
			refusesBadKinds(t, tx, g, a)
		})
}

// Migration 079 on rows stored at 16 and 8 (the values after 078): 16 is moved and 8 is held, the
// `points` column goes, and a game in its rounds, with takes, ranks the same as before because the values
// file prices each kind at what the old column held.
func TestMigration079_KindsKeepAGamesStandings(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	g := newTestGame(t, q, 2)
	a, b := g.Players[0].ID, g.Players[1].ID

	inSchemaBefore(t, pool, []string{"079_prologue_slot_kind"}, func(tx pgx.Tx, txq *dbgen.Queries, ups []string) {
		ctx := context.Background()
		insert := `INSERT INTO prologue_slot_anys (game_id, player_id, round, sheet_type, tile_id, card_suit, card_value, points)
			VALUES ($1, $2, 1, 'titles', $3, 'C', 'K', $4)`
		for i, row := range []struct {
			player int64
			points int
		}{{a, 16}, {a, 8}, {b, 16}} {
			_, err := tx.Exec(ctx, insert, g.Game.ID, row.player, fmt.Sprintf("t%d", i), row.points)
			require.NoError(t, err)
		}
		_, err := txq.InsertPrologueTake(
			ctx,
			dbgen.InsertPrologueTakeParams{GameID: g.Game.ID, FromPlayerID: b, TakerID: a},
		)
		require.NoError(t, err)

		applyAll(t, tx, ups)
		assert.Equal(t, map[string]*string{
			"t0": new(gamepkg.SlotKindMoved), "t1": new(gamepkg.SlotKindHeld), "t2": new(gamepkg.SlotKindMoved),
		}, storedKinds(t, tx, g.Game.ID))
		var hasPoints bool
		require.NoError(t, tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM information_schema.columns
			WHERE table_name = 'prologue_slot_anys' AND column_name = 'points')`).Scan(&hasPoints))
		assert.False(t, hasPoints, "the stored score is gone: only the kind is kept")

		facts, err := loadPointsFacts(ctx, txq, g.Game.ID)
		require.NoError(t, err)
		got := gamepkg.TrackPoints(facts)
		moved, held := gamepkg.Values.NoAssetSlot[gamepkg.SlotKindMoved], gamepkg.Values.NoAssetSlot[gamepkg.SlotKindHeld]
		for _, track := range gamepkg.PointsTracks {
			assert.Equal(t, moved+held, got[a][track], "alice: a moved slot and a held one")
			assert.Equal(
				t,
				moved+gamepkg.Values.TakenFrom,
				got[b][track],
				"bob: a moved slot, and one asset taken from him",
			)
		}
	})
}

func storedKinds(t *testing.T, tx pgx.Tx, gameID int64) map[string]*string {
	t.Helper()
	rows, err := tx.Query(context.Background(),
		`SELECT tile_id, kind FROM prologue_slot_anys WHERE game_id = $1 ORDER BY id`, gameID)
	require.NoError(t, err)
	defer rows.Close()
	got := map[string]*string{}
	for rows.Next() {
		var tile string
		var kind *string
		require.NoError(t, rows.Scan(&tile, &kind))
		got[tile] = kind
	}
	require.NoError(t, rows.Err())
	return got
}

// refusesBadKinds: only the two kinds are stored from here, whatever the values file says.
func refusesBadKinds(t *testing.T, tx pgx.Tx, g testGame, a int64) {
	t.Helper()
	ctx := context.Background()
	for _, bad := range []string{"16", "8", "own", ""} {
		_, err := tx.Exec(ctx, `SAVEPOINT s`)
		require.NoError(t, err)
		_, err = tx.Exec(
			ctx,
			`INSERT INTO prologue_slot_anys (game_id, player_id, round, sheet_type, tile_id, card_suit, card_value, kind)
			VALUES ($1, $2, 1, 'titles', $3, 'D', 'K', $4)`,
			g.Game.ID,
			a,
			"bad"+bad,
			bad,
		)
		require.Error(t, err, "the CHECK refuses kind %q", bad)
		_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
		require.NoError(t, err)
	}
}
