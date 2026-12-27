//go:build integration

package handler

// Each of Propose Decree's moves after the council is one transaction under the plan's row
// lock: the checks, the state, what it makes (a law, a resource, its log line) and the
// close. These tests send a move twice at once, stop the server at every statement of
// enact-law up to its commit, fail the reads it decides by, and check what the table is
// left with.
//
// The council's joins and call-roll were locked already (plan_propose_decree_integration_test.go,
// cast_lock_recheck_integration_test.go).

import (
	"context"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/game"
	"uneasy/model"
)

// ── getting a decree to each step ────────────────────────────────────────────

// pdAtAmend is a marred decree waiting for its first amendment: the preparer is last on
// power, so both others sit on the council and amend in turn. It returns the two amenders,
// first to go first.
func pdAtAmend(t *testing.T, h *planLifecycle) (planID int64, first, second int) {
	t.Helper()
	plan := pdPrepareAndResolve(t, h, 2)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, pdPlayerIdx(t, h, *pd.SignatoryID))
	h.forceRoll(roll.ID, marOutcome, roll.Difficulty-1)
	pd = pdData(t, h, plan.ID)
	require.Len(t, pd.AmendmentOrder, 2)
	return plan.ID, pdPlayerIdx(t, h, pd.AmendmentOrder[0]), pdPlayerIdx(t, h, pd.AmendmentOrder[1])
}

// pdAtAddendum is a passed decree whose preparer is also its signatory (the monarch), so
// the next step is theirs: place the addendum.
func pdAtAddendum(t *testing.T, h *planLifecycle, outcome string) (planID int64, preparer int) {
	t.Helper()
	plan := pdPrepareAndResolve(t, h, 0)
	preparer = h.preparerIdxFor(plan.ID)
	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, preparer)
	result := roll.Difficulty
	if outcome == marOutcome {
		result = roll.Difficulty - 1
	}
	h.forceRoll(roll.ID, outcome, result)
	// The council is the preparer alone, so a mar has nobody to amend it.
	require.Zero(t, pdNextAmender(t, h, plan.ID))
	return plan.ID, preparer
}

// pdAtEnact is pdAtAddendum with the addendum placed: enacting is the only step left.
func pdAtEnact(t *testing.T, h *planLifecycle, outcome string) (planID int64, preparer int) {
	t.Helper()
	planID, preparer = pdAtAddendum(t, h, outcome)
	code, body := h.post(preparer, planPath(planID, "set-addendum"), pdRider("exempting grain"))
	require.Equalf(t, http.StatusOK, code, "set-addendum: %v", body)
	return planID, preparer
}

func pdNextAmender(t *testing.T, h *planLifecycle, planID int64) int64 {
	t.Helper()
	pd := pdData(t, h, planID)
	return pd.NextAmender()
}

func pdRider(text string) map[string]any { return map[string]any{"connector": "and", "addendum": text} }

// pdEnactBody is what enact-law takes: a make names the resource, a mar sends nothing.
func pdEnactBody(outcome string) map[string]any {
	if outcome == marOutcome {
		return map[string]any{}
	}
	return map[string]any{"resource_name": "The Royal Granary", "resource_marginalia": []string{"a full store"}}
}

func pdMove(h *planLifecycle, idx int, planID int64, route string, body any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, planPath(planID, route), body)
	}
}

// pdCodes is the sorted statuses of a race: which request won is the scheduler's.
func pdCodes(res []raceResult) []int {
	out := make([]int, len(res))
	for i, r := range res {
		out[i] = r.code
	}
	slices.Sort(out)
	return out
}

func linesWith(lines []string, text string) int {
	n := 0
	for _, l := range lines {
		if strings.Contains(l, text) {
			n++
		}
	}
	return n
}

func lawCount(t *testing.T, h *planLifecycle) int {
	t.Helper()
	laws, err := h.q.ListLaws(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	return len(laws)
}

// ── one move, two requests ───────────────────────────────────────────────────

func TestDecreeMoves_StartDebateSentTwiceOpensItOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan := pdPrepareResolveNoDebate(t, h, 0)
	preparer := h.preparerIdxFor(plan.ID)

	res := raceHeld(t, h, plan.ID,
		pdMove(h, preparer, plan.ID, "start-debate", map[string]any{"text": "Salt is free."}),
		pdMove(h, preparer, plan.ID, "start-debate", map[string]any{"text": "Salt is taxed."}),
	)

	assert.Equal(t, []int{http.StatusOK, http.StatusConflict}, pdCodes(res), "one opens it, one is refused")
	lines := logBodiesInOrder(t, h)
	assert.Equal(t, 1, linesWith(lines, "opened the council debate"), "one line")
	stored := pdData(t, h, plan.ID).LawText
	assert.Equal(t, 1, linesWith(lines, stored), "the line quotes the text that was stored")
}

// A second start-debate slow enough to read the plan before the first landed used to save
// its copy over a join made in between, unseating the joiner and leaving their asset
// leveraged and their die unspent.
func TestDecreeMoves_ASlowSecondStartDebateKeepsAJoinMadeInBetween(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan := pdPrepareResolveNoDebate(t, h, 0)
	preparer := h.preparerIdxFor(plan.ID)
	joiner := (preparer + 1) % 3
	peer := h.seedPeer(joiner, "a spare peer")
	start := map[string]any{"text": "Salt is free."}

	res := raceHeld(t, h, plan.ID,
		pdMove(h, preparer, plan.ID, "start-debate", start),
		pdMove(h, joiner, plan.ID, "join-council", map[string]any{"asset_ids": []int64{peer}}),
		pdMove(h, preparer, plan.ID, "start-debate", start),
	)

	assert.Equal(t, http.StatusOK, res[0].code, "%v", res[0].body)
	assert.Equal(t, http.StatusConflict, res[2].code, "%v", res[2].body)
	pd := pdData(t, h, plan.ID)
	assert.True(t, pd.DebateStarted)
	// A join that was answered 200 is kept, whichever order the three ran in.
	if res[1].code == http.StatusOK {
		assert.Contains(t, pd.SignatoryPlayerIDs, h.tg.Players[joiner].ID, "the joiner keeps the seat")
	}
}

func TestDecreeMoves_AmendAndSkipAtOnceTakeOneTurn(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, first, _ := pdAtAmend(t, h)
	before := pdData(t, h, planID).LawText

	res := raceHeld(t, h, planID,
		pdMove(h, first, planID, "amend-decree", map[string]any{"text": "Amended: no private armies."}),
		pdMove(h, first, planID, "skip-amend", nil),
	)

	assert.Equal(t, []int{http.StatusOK, http.StatusConflict}, pdCodes(res), "one of them is the turn")
	pd := pdData(t, h, planID)
	assert.Len(t, pd.AmendedBy, 1, "one turn was taken")
	lines := logBodiesInOrder(t, h)
	amended, skipped := linesWith(lines, "amended the decree"), linesWith(lines, "left the decree")
	assert.Equal(t, 1, amended+skipped, "the log says one of them")
	want := before
	if amended == 1 {
		want = "Amended: no private armies."
	}
	assert.Equal(t, want, pd.LawText, "the text is what the log says happened")
}

func TestDecreeMoves_AnAddendumSentTwiceIsPlacedOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, preparer := pdAtAddendum(t, h, makeOutcome)

	res := raceHeld(t, h, planID,
		pdMove(h, preparer, planID, "set-addendum", pdRider("exempting grain")),
		pdMove(h, preparer, planID, "set-addendum", pdRider("exempting salt")),
	)

	assert.Equal(t, []int{http.StatusOK, http.StatusConflict}, pdCodes(res))
	lines := logBodiesInOrder(t, h)
	assert.Equal(t, 1, linesWith(lines, "placed the signatory"), "one line")
	assert.Equal(t, 1, linesWith(lines, "and "+pdData(t, h, planID).Addendum), "for the rider that was stored")
}

func TestDecreeMoves_EnactSentTwiceMakesOneLaw(t *testing.T) {
	for _, outcome := range []string{makeOutcome, marOutcome} {
		t.Run(outcome, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, preparer := pdAtEnact(t, h, outcome)
			laws, resources := lawCount(t, h), pdResourceCount(t, h)

			res := raceHeld(t, h, planID,
				pdMove(h, preparer, planID, "enact-law", pdEnactBody(outcome)),
				pdMove(h, preparer, planID, "enact-law", pdEnactBody(outcome)),
			)

			assert.Equal(t, []int{http.StatusOK, http.StatusConflict}, pdCodes(res))
			assert.Equal(t, laws+1, lawCount(t, h), "one law")
			wantResources := resources
			if outcome == makeOutcome {
				wantResources++
			}
			assert.Equal(t, wantResources, pdResourceCount(t, h), "and one resource on a make")
			assert.Equal(t, 1, linesWith(logBodiesInOrder(t, h), "was enacted"), "one line")
		})
	}
}

// ── what is refused ──────────────────────────────────────────────────────────

// The kickoff announces the plan before it saves the council, with no lock: a debate opened
// in that gap would be erased by that save. So the server waits for the signatory.
func TestDecreeMoves_TheDebateWaitsForTheCouncil(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan := pdPrepareResolveNoDebate(t, h, 0)
	_, err := h.pool.Exec(ctx, `UPDATE plans SET resolution_data = '{}' WHERE id = $1`, plan.ID)
	require.NoError(t, err)

	code, body := h.post(h.preparerIdxFor(plan.ID), planPath(plan.ID, "start-debate"),
		map[string]any{"text": "Salt is free."})

	require.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.False(t, pdData(t, h, plan.ID).DebateStarted)
	assert.Zero(t, linesWith(logBodiesInOrder(t, h), "opened the council debate"))
}

// An amendment of only spaces used to be saved as an empty law.
func TestDecreeMoves_AnAmendmentOfOnlySpacesIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, first, _ := pdAtAmend(t, h)
	before := h.planStateText(planID)

	code, body := h.post(first, planPath(planID, "amend-decree"), map[string]any{"text": "  \n "})

	require.Equalf(t, http.StatusBadRequest, code, "%v", body)
	assert.Equal(t, before, h.planStateText(planID))
	assert.Zero(t, linesWith(logBodiesInOrder(t, h), "amended the decree"))
}

// ── a server that stops, or a read that fails ────────────────────────────────

// statementNames records each statement's sqlc name, in the order it ran.
type statementNames struct {
	mu    sync.Mutex
	names []string
}

var statementName = regexp.MustCompile(`-- name: (\w+) `)

func (s *statementNames) TraceQueryStart(ctx context.Context, _ *pgx.Conn, d pgx.TraceQueryStartData) context.Context {
	s.note(d.SQL)
	return ctx
}

func (s *statementNames) note(sql string) {
	if m := statementName.FindStringSubmatch(sql); m != nil {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.names = append(s.names, m[1])
	}
}

// A batch's statements are never traced as queries, so they are named here.
func (s *statementNames) TraceBatchStart(
	ctx context.Context, _ *pgx.Conn, d pgx.TraceBatchStartData,
) context.Context {
	for _, q := range d.Batch.QueuedQueries {
		s.note(q.SQL)
	}
	return ctx
}

func (s *statementNames) TraceBatchQuery(context.Context, *pgx.Conn, pgx.TraceBatchQueryData) {}

func (s *statementNames) TraceBatchEnd(context.Context, *pgx.Conn, pgx.TraceBatchEndData) {}

func (s *statementNames) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

func (s *statementNames) reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.names = nil
}

func (s *statementNames) taken() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.names)
}

// enactStatements is every statement one successful enact-law runs, in order.
func enactStatements(t *testing.T, outcome string, demand game.DemandOptionWinners) []string {
	t.Helper()
	openTestDB(t)
	cfg, err := pgxpool.ParseConfig(os.Getenv(testDBURLEnv))
	require.NoError(t, err)
	seen := &statementNames{}
	cfg.ConnConfig.Tracer = seen
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	require.NoError(t, err)
	t.Cleanup(pool.Close)
	h := newPlanLifecycleOn(t, pool, 3)
	planID, actor := pdReadyToEnact(t, h, outcome, demand)
	seen.reset()
	code, body := h.post(actor, planPath(planID, "enact-law"), pdEnactBody(outcome))
	require.Equalf(t, http.StatusOK, code, "%v", body)
	return seen.taken()
}

// pdReadyToEnact is pdAtEnact, and when demand names winners, a made Make Demands against
// the decree with them. The actor is whoever enacts: the perform-steps winner if there is one.
func pdReadyToEnact(
	t *testing.T, h *planLifecycle, outcome string, demand game.DemandOptionWinners,
) (planID int64, actor int) {
	t.Helper()
	planID, actor = pdAtEnact(t, h, outcome)
	if len(demand) == 0 {
		return planID, actor
	}
	// The winners are indexes into the harness's players in the caller's map, so a fresh
	// game gets its own ids.
	ids := game.DemandOptionWinners{}
	for option, idx := range demand {
		ids[option] = h.tg.Players[idx].ID
	}
	standIn := int(demand[game.DemandOptionPerformSteps])
	h.seedMadeDemand(standIn, planID, ids)
	return planID, standIn
}

// pdSnapshot is what enact-law changes: all of it moves together, or none of it.
type pdSnapshot struct {
	status    model.PlanStatus
	state     string
	laws      int
	resources int
	lines     int
}

func snapshotDecree(t *testing.T, h *planLifecycle, planID int64) pdSnapshot {
	t.Helper()
	return pdSnapshot{
		status:    mustGetPlan(t, h, planID).Status,
		state:     h.planStateText(planID),
		laws:      lawCount(t, h),
		resources: pdResourceCount(t, h),
		lines:     len(logBodiesInOrder(t, h)),
	}
}

// assertEnacted is the whole of a successful enact-law.
func assertEnacted(t *testing.T, h *planLifecycle, planID int64, before pdSnapshot, outcome string) {
	t.Helper()
	after := snapshotDecree(t, h, planID)
	assert.Equal(t, model.PlanResolved, after.status)
	assert.Equal(t, before.laws+1, after.laws, "one law")
	wantResources := before.resources
	if outcome == makeOutcome {
		wantResources++
	}
	assert.Equal(t, wantResources, after.resources, "the resource on a make")
	assert.NotNil(t, pdData(t, h, planID).LawID, "the plan records its law")
	lines := logBodiesInOrder(t, h)
	assert.Equal(t, 1, linesWith(lines, "was enacted"), "one enactment line")
	assert.Equal(t, 1, linesWith(lines, "Propose Decree succeeded")+linesWith(lines, "Propose Decree marred"),
		"and one resolved line")
}

// stopEnactAt sends enact-law with the server stopping at the (pass+1)-th statement named
// query, and requires all of the move or none of it. It reports whether the statement was
// reached, and whether the move landed (and is then done with).
func stopEnactAt(
	t *testing.T, h *planLifecycle, planID int64, actor int, outcome, query string, pass int32,
) (reached, landed bool) {
	t.Helper()
	before := snapshotDecree(t, h, planID)
	stop := newStopAt(h, query, true, true)
	stop.poison = true
	stop.pass.Store(pass)
	stop.armed.Store(true)
	code, body := postVia(t, h, stoppedRouter(h, stop), actor, planPath(planID, "enact-law"), pdEnactBody(outcome))
	if stop.hits.Load() == 0 {
		require.Equalf(t, http.StatusOK, code, "nothing stopped it: %v", body)
		assertEnacted(t, h, planID, before, outcome)
		return false, true
	}
	after := snapshotDecree(t, h, planID)
	if after != before {
		require.Equalf(t, http.StatusOK, code, "%s #%d: something was kept, so the move succeeded: %v",
			query, pass+1, body)
		assertEnacted(t, h, planID, before, outcome)
		return true, true
	}
	require.NotEqualf(t, http.StatusOK, code, "%s #%d: nothing was kept, so it must not say success", query, pass+1)
	return true, false
}

// Every statement of enact-law up to its commit, stopped as a real database error stops it:
// nothing is left half done, and the same request then works. The statements after the commit
// (the row state) are not stopped: the loop ends at the first one, where the move has landed.
func TestDecreeMoves_EnactStoppedAtAnyStatementIsAllOrNothing(t *testing.T) {
	both := game.DemandOptionWinners{game.DemandOptionPerformSteps: 1, game.DemandOptionKeepAssets: 2}
	for _, tc := range []struct {
		name, outcome string
		demand        game.DemandOptionWinners
	}{
		{"make", makeOutcome, nil},
		{"mar", marOutcome, nil},
		{"make under a demand", makeOutcome, both},
		{"mar under a demand", marOutcome, both},
	} {
		t.Run(tc.name, func(t *testing.T) {
			statements := enactStatements(t, tc.outcome, tc.demand)
			require.Contains(t, statements, "CreateLaw", "the recording caught the move")
			h := newPlanLifecycle(t, 3)
			planID, actor := pdReadyToEnact(t, h, tc.outcome, tc.demand)

			seen := map[string]int32{}
			landed := false
			for i, query := range statements {
				pass := seen[query]
				seen[query]++
				_, landed = stopEnactAt(t, h, planID, actor, tc.outcome, query, pass)
				if landed && !t.Failed() {
					// A statement whose failure the move shrugs off would end the loop early and
					// leave the writes after it untried: the last write is the scene's end.
					require.Containsf(t, statements[:i], "EndScene", "the loop ended early, at %s #%d", query, pass+1)
				}
				if landed || t.Failed() {
					break
				}
			}
			if !landed && !t.Failed() {
				before := snapshotDecree(t, h, planID)
				code, body := h.post(actor, planPath(planID, "enact-law"), pdEnactBody(tc.outcome))
				require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
				assertEnacted(t, h, planID, before, tc.outcome)
			}
		})
	}
}

// The reads enact-law and set-addendum decide by: a failure is a 500 that saves nothing,
// never "no stand-in", "no keep-assets winner" or "no outcome".
func TestDecreeMoves_AFailedReadSavesNothing(t *testing.T) {
	both := game.DemandOptionWinners{game.DemandOptionPerformSteps: 1, game.DemandOptionKeepAssets: 2}
	for _, query := range []string{"GetPlansTargeting", "GetDiceRollByPlanID"} {
		t.Run("enact-law, "+query, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, actor := pdReadyToEnact(t, h, makeOutcome, both)
			before := snapshotDecree(t, h, planID)
			// Every place the move reads it, one at a time.
			for pass := int32(0); ; pass++ {
				stop := newStopAt(h, query, true, true)
				stop.pass.Store(pass)
				stop.armed.Store(true)
				code, body := postVia(t, h, stoppedRouter(h, stop), actor, planPath(planID, "enact-law"),
					pdEnactBody(makeOutcome))
				if stop.hits.Load() == 0 {
					require.Positive(t, pass, "the move read "+query)
					require.Equalf(t, http.StatusOK, code, "%v", body)
					break
				}
				after := snapshotDecree(t, h, planID)
				if after != before {
					require.Equalf(t, http.StatusOK, code, "%v", body)
					break
				}
				require.Equalf(t, http.StatusInternalServerError, code, "read #%d: %v", pass+1, body)
			}
			assertEnacted(t, h, planID, before, makeOutcome)
		})
	}

	t.Run("set-addendum, GetPlansTargeting", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, preparer := pdAtAddendum(t, h, makeOutcome)
		before := h.planStateText(planID)
		stop := newStopAt(h, "GetPlansTargeting", true, true)
		stop.armed.Store(true)

		code, body := postVia(t, h, stoppedRouter(h, stop), preparer, planPath(planID, "set-addendum"),
			pdRider("exempting grain"))

		require.Positive(t, stop.hits.Load())
		require.Equalf(t, http.StatusInternalServerError, code, "%v", body)
		assert.Equal(t, before, h.planStateText(planID))
		assert.Zero(t, linesWith(logBodiesInOrder(t, h), "placed the signatory"))
	})
}

// ── a decree under a demand ──────────────────────────────────────────────────

// A stand-in does the preparer's steps and a keep-assets winner takes what the decree
// makes: two different players, neither the preparer.
func TestDecreeMoves_AStandInEnactsAndAKeepAssetsWinnerTakesTheResource(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	planID, preparer := pdAtAddendum(t, h, makeOutcome)
	standIn, keeper := (preparer+1)%3, (preparer+2)%3
	h.seedMadeDemand(standIn, planID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[standIn].ID,
		game.DemandOptionKeepAssets:   h.tg.Players[keeper].ID,
	})

	for _, idx := range []int{preparer, keeper} {
		code, body := h.post(idx, planPath(planID, "set-addendum"), pdRider("exempting grain"))
		require.Equalf(t, http.StatusForbidden, code, "%d signs: %v", idx, body)
	}
	code, body := h.post(standIn, planPath(planID, "set-addendum"), pdRider("exempting grain"))
	require.Equalf(t, http.StatusOK, code, "%v", body)
	for _, idx := range []int{preparer, keeper} {
		code, body = h.post(idx, planPath(planID, "enact-law"), pdEnactBody(makeOutcome))
		require.Equalf(t, http.StatusForbidden, code, "%d enacts: %v", idx, body)
	}
	code, body = h.post(standIn, planPath(planID, "enact-law"), pdEnactBody(makeOutcome))
	require.Equalf(t, http.StatusOK, code, "%v", body)

	pd := pdData(t, h, planID)
	require.NotNil(t, pd.ResourceAssetID)
	resource, err := h.q.GetAssetByID(ctx, *pd.ResourceAssetID)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[keeper].ID, resource.OwnerID, "the keep-assets winner takes it")
	demand := "At " + playerDisplayName(ctx, h.q, h.tg.Players[standIn].ID) + "'s demand, " +
		playerDisplayName(ctx, h.q, h.tg.Players[preparer].ID)
	lines := logBodiesInOrder(t, h)
	assert.Equal(t, 1, linesWith(lines, demand+" placed the signatory"), "the signing is the stand-in's")
	assert.Equal(t, 1, linesWith(lines, demand+" created a new resource"), "and so is the resource's making")
}

// ── the log ──────────────────────────────────────────────────────────────────

// Enacting posts the enactment, then "resolved", then the council scene's end, then what
// comes next: the order it was in when each was a step of its own.
func TestDecreeMoves_EnactLogsTheLawThenTheClose(t *testing.T) {
	for _, outcome := range []string{makeOutcome, marOutcome} {
		t.Run(outcome, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			planID, preparer := pdAtEnact(t, h, outcome)
			before := len(logBodiesInOrder(t, h))

			code, body := h.post(preparer, planPath(planID, "enact-law"), pdEnactBody(outcome))
			require.Equalf(t, http.StatusOK, code, "%v", body)

			lines := logBodiesInOrder(t, h)[before:]
			require.GreaterOrEqual(t, len(lines), 2)
			assert.Contains(t, lines[0], "was enacted")
			assert.Regexp(t, `^Propose Decree (succeeded|marred)`, lines[1])
			assert.Equal(t, "Propose Decree — the scene ends.", lines[len(lines)-1])
		})
	}
}

// ── the finale ───────────────────────────────────────────────────────────────

// An Explosive Finale's row 13 starts the next plan straight off a close, so enact-law's own
// transaction is what the next plan starts from: the law and "resolved" read before its opening.
func TestDecreeMoves_EnactOnTheFinalesLastRowStartsTheNextPlan(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	h.jumpToRow(publicRecordRowCount)
	setEndingMode(t, h, EndingModeExplosiveFinale)
	decree := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0],
		model.PlanProposeDecree, model.CategoryPower, publicRecordRowCount)
	require.NoError(t, h.q.SetPlanFinaleBonus(ctx, decree.ID))
	next := queueRow13Plan(t, h, 2, 5)
	broadcastRowState(ctx, h.q, h.manager, h.tg.Game.ID) // row 13 opens: the decree starts
	require.Equal(t, model.PlanResolving, mustGetPlan(t, h, decree.ID).Status)

	preparer := h.preparerIdxFor(decree.ID)
	pdStartDebate(t, h, decree.ID)
	pdDeclineRemaining(t, h, decree.ID)
	roll := pdCallRoll(t, h, decree.ID, preparer)
	h.forceRoll(roll.ID, makeOutcome, roll.Difficulty)
	code, body := h.post(preparer, planPath(decree.ID, "set-addendum"), pdRider("exempting grain"))
	require.Equalf(t, http.StatusOK, code, "%v", body)
	require.Equal(t, model.PlanPending, mustGetPlan(t, h, next).Status, "the next plan has not started")

	code, body = h.post(preparer, planPath(decree.ID, "enact-law"), pdEnactBody(makeOutcome))
	require.Equalf(t, http.StatusOK, code, "%v", body)

	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, decree.ID).Status)
	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, next).Status, "the close started the next plan")
	lines := logBodiesInOrder(t, h)
	enacted := indexOfLine(lines, "was enacted")
	resolved := indexOfLine(lines, "Propose Decree succeeded")
	opening := indexOfLine(lines, "Spread Propaganda is resolving.")
	require.GreaterOrEqual(t, enacted, 0, "%v", lines)
	require.GreaterOrEqual(t, opening, 0, "%v", lines)
	assert.Less(t, enacted, resolved, "%v", lines)
	assert.Less(t, resolved, opening, "%v", lines)
}

// ── the held-route cases (broadcast_after_commit_integration_test.go) ────────

// decreeHeldCases drives each of the five moves to a rollback and to a commit.
func decreeHeldCases() []heldRouteCase {
	// state is a move whose only effects are on the plan and in the log.
	state := func(h *planLifecycle, planID int64) func(t *testing.T) {
		before := h.planStateText(planID)
		return func(t *testing.T) {
			assert.Equal(t, before, h.planStateText(planID), "the rolled-back move changed the plan")
		}
	}
	move := func(name string, setup func(*testing.T, *planLifecycle) heldRoute) heldRouteCase {
		return heldRouteCase{name: "propose_decree " + name, players: 3, setup: setup}
	}
	enact := func(outcome string) heldRouteCase {
		return move("enact-law ("+outcome+")", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, preparer := pdAtEnact(t, h, outcome)
			before := snapshotDecree(t, h, planID)
			return heldRoute{
				idx: preparer, path: planPath(planID, "enact-law"), body: pdEnactBody(outcome),
				okCode: http.StatusOK, plan: true,
				unchanged: func(t *testing.T) {
					assert.Equal(t, before, snapshotDecree(t, h, planID), "the rolled-back enactment kept something")
				},
			}
		})
	}
	return []heldRouteCase{
		move("start-debate", func(t *testing.T, h *planLifecycle) heldRoute {
			plan := pdPrepareResolveNoDebate(t, h, 0)
			return heldRoute{
				idx: h.preparerIdxFor(plan.ID), path: planPath(plan.ID, "start-debate"),
				body: map[string]any{"text": "Salt is free."}, okCode: http.StatusOK, plan: true,
				unchanged: state(h, plan.ID),
			}
		}),
		move("amend-decree", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, first, _ := pdAtAmend(t, h)
			return heldRoute{
				idx: first, path: planPath(planID, "amend-decree"), body: map[string]any{"text": "Amended."},
				okCode: http.StatusOK, plan: true, unchanged: state(h, planID),
			}
		}),
		move("skip-amend", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, first, _ := pdAtAmend(t, h)
			return heldRoute{
				idx: first, path: planPath(planID, "skip-amend"),
				okCode: http.StatusOK, plan: true, unchanged: state(h, planID),
			}
		}),
		move("set-addendum", func(t *testing.T, h *planLifecycle) heldRoute {
			planID, preparer := pdAtAddendum(t, h, makeOutcome)
			return heldRoute{
				idx: preparer, path: planPath(planID, "set-addendum"), body: pdRider("exempting grain"),
				okCode: http.StatusOK, plan: true, unchanged: state(h, planID),
			}
		}),
		enact(makeOutcome),
		enact(marOutcome),
	}
}
