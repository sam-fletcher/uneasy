//go:build integration

package handler

// The row state's first reads go as one batch (dbgen.RowStateReads): these hold
// it to the generated queries it queues, and show that a read failing inside it
// is a failed request with nothing written.

import (
	"context"
	"net/http"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// generatedRowStateReads is dbgen.RowStateReads put together from the eight
// generated methods, one statement at a time.
func generatedRowStateReads(t *testing.T, q *dbgen.Queries, gameID int64, row int16) *dbgen.RowStateReads {
	t.Helper()
	ctx := context.Background()
	out := &dbgen.RowStateReads{}
	var err error

	roll, err := q.GetOpenRollByGame(ctx, gameID)
	if !isNoRows(err) {
		require.NoError(t, err)
		out.OpenRoll = &roll
	}
	out.Claims, err = q.ListOpenSurrenderClaimsByGame(ctx, gameID)
	require.NoError(t, err)
	out.Wars, err = q.ListActiveWarsByGame(ctx, gameID)
	require.NoError(t, err)
	out.Plans, err = q.ListPlansByGame(ctx, gameID)
	require.NoError(t, err)
	out.MissingMainCharacter, err = q.ListPlayersMissingMainCharacter(ctx, gameID)
	require.NoError(t, err)
	recent, err := q.GetMostRecentResolvedPlanOnRow(ctx, dbgen.GetMostRecentResolvedPlanOnRowParams{
		GameID: gameID, RowNumber: &row,
	})
	if !isNoRows(err) {
		require.NoError(t, err)
		out.RecentResolved = &recent
	}
	out.RowScenes, err = q.ListScenesForRow(ctx, dbgen.ListScenesForRowParams{GameID: gameID, RowNumber: row})
	require.NoError(t, err)
	out.DueArrivals, err = q.ListDueLateArrivals(ctx, dbgen.ListDueLateArrivalsParams{GameID: gameID, RowNumber: row})
	require.NoError(t, err)
	return out
}

// seedEveryRowStateRead gives each of the eight reads at least one row.
func seedEveryRowStateRead(t *testing.T, q *dbgen.Queries, tg testGame) (row int16) {
	t.Helper()
	ctx := context.Background()
	game, first, second := tg.Game, tg.Players[0], tg.Players[1]
	row = game.CurrentRow

	resolved := createPlanOnRow(t, q, &game, &first, model.PlanMakeIntroductions, model.CategoryEsteem, row)
	outcome := makeOutcome
	require.NoError(t, q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: resolved.ID, Result: &outcome}))
	origin := createPlanOnRow(t, q, &game, &second, model.PlanMakeWar, model.CategoryPower, row)

	_, err := q.CreateDiceRoll(ctx, dbgen.CreateDiceRollParams{
		GameID: game.ID, PlanID: &origin.ID, RowNumber: &row, ActorID: first.ID, Difficulty: 3, Stage: stageVoting,
	})
	require.NoError(t, err)
	war, err := q.CreateWar(ctx, dbgen.CreateWarParams{GameID: game.ID, OriginPlanID: origin.ID, StartedAtRow: row})
	require.NoError(t, err)
	require.NoError(t, q.CreateSurrenderClaim(ctx, dbgen.CreateSurrenderClaimParams{
		WarID: war.ID, SurrenderedID: first.ID, ClaimantID: second.ID,
	}))
	mc, err := q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: game.ID, OwnerID: first.ID,
	})
	require.NoError(t, err)
	require.NoError(t, q.DestroyAsset(ctx, mc.ID))
	startTurnScene(t, q, &game, &first)
	_, err = q.CreateLateArrival(ctx, dbgen.CreateLateArrivalParams{
		GameID: game.ID, OriginPlanID: origin.ID, PlayerID: second.ID, RowNumber: row, Name: "A newcomer",
	})
	require.NoError(t, err)
	return row
}

// The batch returns what the generated methods do, on a pool and inside a
// transaction, the first time on a connection (the statements prepared with it)
// and after.
func TestRowStateReadsMatchTheGeneratedQueries(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	empty := newTestGame(t, q, 2)
	full := newTestGame(t, q, 2)
	row := seedEveryRowStateRead(t, q, full)

	want := generatedRowStateReads(t, q, full.Game.ID, row)
	require.NotNil(t, want.OpenRoll)
	require.NotEmpty(t, want.Claims)
	require.NotEmpty(t, want.Wars)
	require.NotEmpty(t, want.Plans)
	require.NotEmpty(t, want.MissingMainCharacter)
	require.NotNil(t, want.RecentResolved)
	require.NotEmpty(t, want.RowScenes)
	require.NotEmpty(t, want.DueArrivals)

	nothing := generatedRowStateReads(t, q, empty.Game.ID, empty.Game.CurrentRow)

	check := func(what string, q *dbgen.Queries) {
		for _, when := range []string{"cold", "warm"} {
			got, err := q.RowStateReads(ctx, full.Game.ID, row)
			require.NoErrorf(t, err, "%s, %s", what, when)
			assert.Equalf(t, want, got, "%s, %s", what, when)

			got, err = q.RowStateReads(ctx, empty.Game.ID, empty.Game.CurrentRow)
			require.NoErrorf(t, err, "%s, %s, empty", what, when)
			assert.Equalf(t, nothing, got, "%s, %s, empty", what, when)
		}
	}

	fresh, err := pgxpool.New(ctx, pool.Config().ConnString())
	require.NoError(t, err)
	t.Cleanup(fresh.Close)
	check("pool", dbgen.New(fresh))

	fresh.Reset()
	require.NoError(t, dbgen.New(fresh).InTx(ctx, func(tx *dbgen.Queries) error {
		check("transaction", tx)
		return nil
	}))
}

// A statement the database refuses part way through the batch is the error
// returned. The transaction it was in is aborted, as it is running the reads one
// at a time, and the connection is good again once it has rolled back.
func TestRowStateReadsReturnsTheFailedStatement(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()
	g := newTestGame(t, q, 2)

	for _, when := range []string{"cold", "warm"} {
		conn, err := pool.Acquire(ctx)
		require.NoError(t, err)
		if when == "warm" {
			_, err = dbgen.New(conn).RowStateReads(ctx, g.Game.ID, g.Game.CurrentRow)
			require.NoError(t, err)
		}
		tx, err := conn.Begin(ctx)
		require.NoError(t, err)
		// The last read but one, so that one is left for Postgres to skip.
		_, err = tx.Exec(ctx, "ALTER TABLE scenes RENAME COLUMN situation TO gone")
		require.NoError(t, err)

		got, err := q.WithTx(tx).RowStateReads(ctx, g.Game.ID, g.Game.CurrentRow)

		require.ErrorContainsf(t, err, "situation", "%s", when)
		assert.Nil(t, got, when)
		_, err = tx.Exec(ctx, "SELECT 1")
		require.ErrorContains(t, err, "current transaction is aborted", when)
		require.NoError(t, tx.Rollback(ctx))
		_, err = dbgen.New(conn).RowStateReads(ctx, g.Game.ID, g.Game.CurrentRow)
		require.NoErrorf(t, err, "%s: after the rollback", when)
		conn.Release()
		pool.Reset()
	}
}

// A handle that cannot send a batch is refused, not silently read one at a time:
// a database wrapper without a SendBatch would be read around.
func TestRowStateReadsNeedsABatch(t *testing.T) {
	_, err := dbgen.New(noBatches{}).RowStateReads(context.Background(), 1, 1)
	require.ErrorIs(t, err, dbgen.ErrNoBatches)
}

type noBatches struct{ dbgen.DBTX }

// A wrapper's transaction must see a batched read too. An embedded pgx.Tx brings a
// SendBatch of its own, so losing the wrapper's would fail nothing else.
func TestRowStateReads_AWrappedTransactionSeesTheBatch(t *testing.T) {
	pool := openTestDB(t)
	ctx := context.Background()
	g := newTestGame(t, dbgen.New(pool), 2)
	hooked := 0
	noted := &recordingDB{pool: pool}
	wrappers := map[string]interface {
		Begin(ctx context.Context) (pgx.Tx, error)
	}{
		"queryHook":   &queryHook{pool: pool, name: "ListPlansByGame", before: func() { hooked++ }, inTx: true},
		"recordingDB": noted,
	}

	for name, wrapper := range wrappers {
		tx, err := wrapper.Begin(ctx)
		require.NoError(t, err)
		_, err = dbgen.New(pool).WithTx(tx).RowStateReads(ctx, g.Game.ID, g.Game.CurrentRow)
		require.NoError(t, err, name)
		require.NoError(t, tx.Rollback(ctx))
	}

	assert.Equal(t, 1, hooked, "hookedTx")
	assert.Contains(t, noted.seen, "ListPlansByGame", "noteTx")
}

// The re-check of the row state under the game's lock reads in the batch: a read
// that fails there answers 500, and the turn neither ends nor writes anything.
func TestRefresh_FailedReadInTheBatchWritesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	focus := h.focusPlayerIdx()
	h.finishTurnScene(focus)
	rowBefore, holderBefore := h.currentRow(), h.focusHolder()
	posts := h.count("SELECT count(*) FROM scene_posts WHERE game_id = $1", h.tg.Game.ID)

	h.postFailingInMove(focus, "ListDueLateArrivals", 0,
		budgetPath(h, "/refresh-assets"), map[string]any{"asset_ids": []int64{}})

	assert.Equal(t, rowBefore, h.currentRow())
	assert.Equal(t, holderBefore, h.focusHolder())
	assert.Equal(t, posts, h.count("SELECT count(*) FROM scene_posts WHERE game_id = $1", h.tg.Game.ID))
}

// A plan's close reads the row state in its move's transaction, for the closing
// post. The post can do without it, but the transaction is Postgres's: a read
// that fails there takes the whole move with it.
func TestPlanClose_FailedReadInTheBatchWritesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, preparerIdx, targetIdx, _, requestedPeer := ecToMarWithRequest(t, h)
	posts := h.count("SELECT count(*) FROM scene_posts WHERE game_id = $1", h.tg.Game.ID)

	stop := newStopAt(h, "ListDueLateArrivals", true, false)
	stop.poison = true
	stop.armed.Store(true)
	code, body := postVia(t, h, stoppedRouter(h, stop), targetIdx, planPath(plan.ID, "make-choice"),
		map[string]any{"result": "mar", "choices": []string{"forfeit"}})

	require.Positive(t, stop.hits.Load(), "the batch was never stopped: %v", body)
	require.Equalf(t, http.StatusInternalServerError, code, "%v", body)
	h.requirePlanStatus(plan.ID, model.PlanResolving)
	peer, err := h.q.GetAssetByID(ctx, requestedPeer)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[preparerIdx].ID, peer.OwnerID, "the forfeit rolled back")
	assert.Equal(t, posts, h.count("SELECT count(*) FROM scene_posts WHERE game_id = $1", h.tg.Game.ID))
}
