//go:build integration

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// Round-trip budgets for the hand-offs: a turn ending, a row advancing, the next
// plan starting. The table draws the next step only when row_state.changed
// arrives, and production pays about 25ms for each database round trip the server
// makes before sending it, so these count that serial chain (row_state_trips in
// the dev "db trace" line), not statements: reads that go out together cost one.

// slowTracer is the dev round-trip counter with every statement held open for a
// moment, so that statements sent together always overlap and are counted as one
// trip, however fast the test database is. It is the same tracer the dev server
// runs with UNEASY_DB_TRIP_DELAY set (docs/development/dev-testing-workflow.md).
var slowTracer = appMiddleware.QueryTracer{Delay: 20 * time.Millisecond}

// tripLifecycle is tracedLifecycle for a turn's requests: they are posted by the
// focus player, to a path under the table.
func tripLifecycle(t *testing.T, n int) (*planLifecycle, func(path string, body any) int) {
	t.Helper()
	h, trips := tracedLifecycle(t, n)
	return h, func(path string, body any) int {
		t.Helper()
		return trips(h.focusPlayerIdx(), budgetPath(h, path), body)
	}
}

// tracedLifecycle is a planLifecycle whose requests are traced as the dev server's
// are, and a function that posts and returns the round trips spent before the row
// state went out.
func tracedLifecycle(t *testing.T, n int) (*planLifecycle, func(playerIdx int, path string, body any) int) {
	t.Helper()
	h, traced := tracedHarness(t, n)
	return h, func(playerIdx int, path string, body any) int {
		t.Helper()
		trace := traced(func() {
			code, resp := h.post(playerIdx, path, body)
			require.Lessf(t, code, http.StatusMultipleChoices, "%s: %v", path, resp)
		})
		require.Positive(t, trace.RowStateTrips, "%s sent no row state", path)
		return trace.RowStateTrips
	}
}

// requestTrace is a request's "db trace" line.
type requestTrace struct {
	Msg           string `json:"msg"`
	Trips         int    `json:"trips"`
	RowStateTrips int    `json:"row_state_trips"`
}

// tracedHarness is a planLifecycle whose requests are traced as the dev server's
// are, and a function that runs one request, with connections ready for it, and
// returns its trace.
func tracedHarness(t *testing.T, n int) (*planLifecycle, func(request func()) requestTrace) {
	t.Helper()
	openTestDB(t) // migrates and truncates

	cfg, err := pgxpool.ParseConfig(os.Getenv(testDBURLEnv))
	require.NoError(t, err)
	cfg.ConnConfig.Tracer = slowTracer
	// Enough for every fan-out to have its connections ready: a read waiting for
	// one to be opened would be counted as a trip of its own.
	cfg.MaxConns = 16
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	require.NoError(t, err)
	t.Cleanup(pool.Close)

	h := newPlanLifecycleOn(t, pool, n)
	var logged bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logged, &slog.HandlerOptions{Level: slog.LevelDebug}))
	h.router = appMiddleware.QueryTraceLog(logger)(h.router)

	return h, func(request func()) requestTrace {
		t.Helper()
		var warm []*pgxpool.Conn
		for range 8 {
			conn, err := pool.Acquire(context.Background())
			require.NoError(t, err)
			warm = append(warm, conn)
		}
		for _, conn := range warm {
			conn.Release()
		}

		logged.Reset()
		request()

		lines := strings.Split(strings.TrimSpace(logged.String()), "\n")
		var trace requestTrace
		require.NoError(t, json.Unmarshal([]byte(lines[len(lines)-1]), &trace))
		require.Equal(t, "db trace", trace.Msg)
		return trace
	}
}

func (h *planLifecycle) currentRow() int16 {
	h.t.Helper()
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	return game.CurrentRow
}

func assertTripBudget(t *testing.T, what string, got, budget int) {
	t.Helper()
	assert.LessOrEqualf(t, got, budget,
		"%s: %d round trips before the row state (about %dms in production); budget is %d",
		what, got, got*25, budget)
	t.Logf("%s: %d round trips (budget %d)", what, got, budget)
}

// ── A turn end that advances the row ─────────────────────────────────────────

// Refreshing ends the turn.
const turnEndRowAdvanceTripBudget = 16

func TestHandOffTrips_TurnEndAdvancingTheRow(t *testing.T) {
	h, trips := tripLifecycle(t, 5)
	h.finishTurnScene(h.focusPlayerIdx())
	before := h.currentRow()

	got := trips("/refresh-assets", map[string]any{"asset_ids": []int64{}})

	require.Equal(t, before+1, h.currentRow())
	assertTripBudget(t, "turn end, row advance", got, turnEndRowAdvanceTripBudget)
}

// Preparing a plan ends the turn too, after its own checks and writes.
const prepareRowAdvanceTripBudget = 22

func TestHandOffTrips_PreparePlanAdvancingTheRow(t *testing.T) {
	h, trips := tripLifecycle(t, 5)
	h.finishTurnScene(h.focusPlayerIdx())
	before := h.currentRow()
	notes := "A question for the archivists."

	got := trips("/prepare-plan", PreparePlanRequest{
		PlanType: model.PlanSeekAnswers, PreparationNotes: &notes,
	})

	require.Equal(t, before+1, h.currentRow())
	assertTripBudget(t, "prepare-plan, row advance", got, prepareRowAdvanceTripBudget)
}

// ── A row advance across the ranking update ──────────────────────────────────

const rankingRowAdvanceTripBudget = 18

// countRankingRowAdvance ends the turn on row 4 with a plan token held in two
// categories, so the pass crosses the engrailed line.
func countRankingRowAdvance(t *testing.T, players int) int {
	t.Helper()
	ctx := context.Background()
	h, trips := tripLifecycle(t, players)
	for i, pt := range []model.PlanType{model.PlanExchangeCourtiers, model.PlanSeekAnswers} {
		category := model.CategoryPower
		if pt == model.PlanSeekAnswers {
			category = model.CategoryKnowledge
		}
		plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[i], pt, category, 8)
		_, err := h.q.CreatePlanToken(ctx, dbgen.CreatePlanTokenParams{
			GameID: h.tg.Game.ID, PlanType: pt, PlayerID: h.tg.Players[i].ID, PlanID: plan.ID,
		})
		require.NoError(t, err)
	}
	h.jumpToRow(4)
	h.finishTurnScene(h.focusPlayerIdx())

	got := trips("/refresh-assets", map[string]any{"asset_ids": []int64{}})

	require.EqualValues(t, 5, h.currentRow())
	return got
}

func TestHandOffTrips_RowAdvanceAcrossRankingUpdate(t *testing.T) {
	assertTripBudget(t, "row advance across the ranking update",
		countRankingRowAdvance(t, 5), rankingRowAdvanceTripBudget)
}

// The update names every ranked player and writes every slot; neither may cost a
// round trip each. It cost one per name and one per slot (15).
func TestHandOffTrips_RankingUpdateIndependentOfRoster(t *testing.T) {
	assert.Equal(t, countRankingRowAdvance(t, 2), countRankingRowAdvance(t, 5))
}

// ── A scene ending into the preparation step ─────────────────────────────────

// The whole request. What the focus player may prepare goes out with the row state, and is one of these trips.
const sceneEndTripBudget = 10

func TestHandOffTrips_SceneEndingIntoPreparation(t *testing.T) {
	h, trips := tripLifecycle(t, 5)
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	startTurnScene(t, h.q, &game, &h.tg.Players[h.focusPlayerIdx()])

	got := trips("/end-scene", map[string]any{"record_line": "It closes."})

	require.Equal(t, model.RowStatePostSceneAction, h.rowState().Kind)
	assertTripBudget(t, "scene ending", got, sceneEndTripBudget)
}

// ── A turn end that starts the row's next plan ───────────────────────────────

// No row advance: the marker passes and the row's second plan kicks off, which
// reads and writes what that plan type needs.
const nextPlanKickoffTripBudget = 23

func TestHandOffTrips_TurnEndStartingTheNextPlan(t *testing.T) {
	ctx := context.Background()
	h, trips := tripLifecycle(t, 5)
	// Two different plans: a lower-ranked player may not prepare one a
	// higher-ranked player already has.
	intro, question := "Two useful people from the provinces.", "A question for the archivists."
	const peers = 2
	first := h.prepare(PreparePlanRequest{
		PlanType: model.PlanMakeIntroductions, PreparationNotes: &intro, PeerCount: peers,
	})
	second := h.prepare(PreparePlanRequest{PlanType: model.PlanSeekAnswers, PreparationNotes: &question})

	// Move both to the current row, the first already resolved: the focus player
	// then owes a follow scene, and the second plan waits for their turn to end.
	row := h.currentRow()
	for order, plan := range []dbgen.Plan{first, second} {
		require.NoError(t, h.q.SetPlanRowAndOrder(ctx, dbgen.SetPlanRowAndOrderParams{
			ID: plan.ID, RowNumber: &row, RowOrder: int16(order),
		}))
	}
	outcome := makeOutcome
	require.NoError(t, h.q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: first.ID, Result: &outcome}))
	focus := h.focusPlayerIdx()
	code, body := h.post(focus, budgetPath(h, "/scenes"), map[string]any{
		"situation": "Afterwards.", "location_custom": "The Long Gallery",
		"time_elapsed": "days", "present_peer_ids": []int64{},
	})
	require.Equalf(t, http.StatusCreated, code, "follow scene: %v", body)
	h.finishTurnScene(focus)

	got := trips("/refresh-assets", map[string]any{"asset_ids": []int64{}})

	require.Equal(t, row, h.currentRow(), "the row holds for its second plan")
	started, err := h.q.GetPlanByID(ctx, second.ID)
	require.NoError(t, err)
	require.Equal(t, model.PlanResolving, started.Status)
	assertTripBudget(t, "turn end, next plan", got, nextPlanKickoffTripBudget)
}

// ── A plan closing ───────────────────────────────────────────────────────────

// The last choice of a marred Exchange Courtiers closes the plan in its own
// transaction, which reads the row state for the closing post's "Next: …"; the
// row state the table draws from is read again after the commit.
const planCloseTripBudget = 28

func TestHandOffTrips_PlanClosingOnItsLastChoice(t *testing.T) {
	h, trips := tracedLifecycle(t, 5)
	plan, _, targetIdx, _, _ := ecToMarWithRequest(t, h)

	got := trips(targetIdx, planPath(plan.ID, "make-choice"),
		map[string]any{"result": "mar", "choices": []string{"forfeit"}})

	h.requireResolved(plan.ID, marOutcome)
	assertTripBudget(t, "plan closing", got, planCloseTripBudget)
}
