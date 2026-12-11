//go:build integration

// handler/prologue_takes_integration_test.go — the 5 a player scores each time an asset is taken
// from them (RULINGS, "Points replace the ANY bidding", 2026-12-11). Each take is kept as a row
// (prologue_takes) because a card's own row keeps only its latest move. The rule itself is pinned by
// the case table in game/prologue_points_test.go; these check what feeds it: the claim writes the row,
// the client reads it, a game already in its rounds gets its earlier takes back from the log, and a
// no-asset slot stored under the old values is converted by the migration.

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
// card has changed hands twice. The points the server ranks with count all three takes, 5 for the
// player each was taken from (alice, carol, then bob), and the table's page reads the same rows,
// naming no card and no track.
func TestTakes_AChainScoresForEveryPlayerTakenFrom(t *testing.T) {
	card, a1, _, b1, b2 := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 3)
	alice, bob := h.players[0], h.players[1]

	h.roundOne(a1)                // round 1: alice makes the card; carol's tile makes the other one
	res := h.claimReq(req(1, b1)) // round 2: bob takes both
	require.Equal(t, http.StatusOK, res.code, res.body)
	var reply struct {
		Takes []dbgen.PrologueTake `json:"takes"`
	}
	require.NoError(t, json.Unmarshal([]byte(res.body), &reply))
	carol := h.players[2]
	require.Len(t, reply.Takes, 2, "the claim's own reply carries its takes, which the client's live board counts")
	assert.Equal(t, []int64{alice.ID, carol.ID}, []int64{reply.Takes[0].FromPlayerID, reply.Takes[1].FromPlayerID})
	assert.Equal(t, []int64{bob.ID, bob.ID}, []int64{reply.Takes[0].TakerID, reply.Takes[1].TakerID})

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
			assert.Equal(t, without[p.ID][track]+gamepkg.TakenFromPoints, with[p.ID][track],
				"player %d lost one asset, so 5 on %s: bob's loss counts too, though alice took it back", p.ID, track)
		}
	}

	// What the page reads: both takes, and not a card or a track among them.
	rr := getAs(t, h.q, h.router, fmt.Sprintf("/api/tables/%d/prologue/cards", h.game.ID), h.players[2])
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var read struct {
		Takes []map[string]any `json:"takes"`
	}
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &read))
	require.Len(t, read.Takes, 3)
	for _, tk := range read.Takes {
		assert.ElementsMatch(t, []string{"id", "game_id", "from_player_id", "taker_id", "created_at"}, keysOf(tk),
			"a take names who lost and who took, never the asset: it shows nothing a sealed peer hides")
	}
}

func keysOf(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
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

// inBeforeMigration078 runs fn in a transaction with the schema taken back to before migration 078
// (its down file), hands fn the SQL to apply 078 again, and rolls everything back.
func inBeforeMigration078(t *testing.T, pool *pgxpool.Pool, fn func(tx pgx.Tx, q *dbgen.Queries, up string)) {
	t.Helper()
	ctx := context.Background()
	down, err := os.ReadFile("../db/migrations/078_prologue_takes.down.sql")
	require.NoError(t, err)
	up, err := os.ReadFile("../db/migrations/078_prologue_takes.up.sql")
	require.NoError(t, err)
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = tx.Exec(ctx, string(down))
	require.NoError(t, err)
	fn(tx, dbgen.New(tx), string(up))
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

	inBeforeMigration078(t, pool, func(tx pgx.Tx, q *dbgen.Queries, up string) {
		logTake(t, q, g.Game.ID, b, a, nil) // b lost it to a ...
		logTake(t, q, g.Game.ID, a, c, nil) // ... and a lost it to c
		logTake(t, q, g.Game.ID, c, b, nil) // and c lost one to b
		row := int16(3)
		logTake(t, q, g.Game.ID, a, b, &row)                                        // a Main Event take
		logTake(t, q, later.Game.ID, later.Players[0].ID, later.Players[1].ID, nil) // a game past the Prologue
		logTake(t, q, g.Game.ID, a, later.Players[0].ID, nil)                       // a player of another game

		_, err := tx.Exec(ctx, up)
		require.NoError(t, err)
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
// row to 16 or 8, so a game already in the Prologue scores under the new rule, and the table then accepts
// only the two new values. The test takes the schema back to before 078 inside a transaction, stores one row
// of each old kind, applies 078's up file and reads the rows; the transaction is rolled back.
func TestMigration078_ConvertsStoredSlotScores(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	g := newTestGame(t, q, 2)
	a := g.Players[0].ID

	inBeforeMigration078(t, pool, func(tx pgx.Tx, _ *dbgen.Queries, up string) {
		convertsStoredSlotScores(t, tx, g, a, up)
	})
}

func convertsStoredSlotScores(t *testing.T, tx pgx.Tx, g testGame, a int64, up string) {
	t.Helper()
	ctx := context.Background()
	var err error
	for i, points := range []int{11, 3, 11} {
		_, err = tx.Exec(
			ctx,
			`INSERT INTO prologue_slot_anys (game_id, player_id, round, sheet_type, tile_id, card_suit, card_value, points)
			VALUES ($1, $2, 1, 'titles', $3, 'C', 'K', $4)`,
			g.Game.ID,
			a,
			fmt.Sprintf("t%d", i),
			points,
		)
		require.NoError(t, err, "the old CHECK accepts %d", points)
	}
	_, err = tx.Exec(
		ctx,
		`INSERT INTO prologue_slot_anys (game_id, player_id, round, sheet_type, tile_id, card_suit, card_value)
		VALUES ($1, $2, 1, 'titles', 'no-score', 'C', 'K')`,
		g.Game.ID,
		a,
	) // a row from before the score was kept
	require.NoError(t, err)

	_, err = tx.Exec(ctx, up)
	require.NoError(t, err)
	rows, err := tx.Query(
		ctx,
		`SELECT tile_id, points FROM prologue_slot_anys WHERE game_id = $1 ORDER BY id`,
		g.Game.ID,
	)
	require.NoError(t, err)
	got := map[string]*int16{}
	for rows.Next() {
		var tile string
		var points *int16
		require.NoError(t, rows.Scan(&tile, &points))
		got[tile] = points
	}
	rows.Close()
	require.NoError(t, rows.Err())
	assert.Equal(t, int16(16), *got["t0"], "11 becomes 16")
	assert.Equal(t, int16(8), *got["t1"], "3 becomes 8")
	assert.Equal(t, int16(16), *got["t2"])
	assert.Nil(t, got["no-score"], "a row with no score stays without one")

	// Only the new values are stored from here.
	for _, bad := range []int{3, 11, 5} {
		_, err = tx.Exec(ctx, `SAVEPOINT s`)
		require.NoError(t, err)
		_, err = tx.Exec(
			ctx,
			`INSERT INTO prologue_slot_anys (game_id, player_id, round, sheet_type, tile_id, card_suit, card_value, points)
			VALUES ($1, $2, 1, 'titles', $3, 'D', 'K', $4)`,
			g.Game.ID,
			a,
			fmt.Sprintf("bad%d", bad),
			bad,
		)
		require.Error(t, err, "the CHECK refuses %d", bad)
		_, err = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT s`)
		require.NoError(t, err)
	}
}
