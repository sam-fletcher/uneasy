//go:build integration

package handler

// A player's phone drops the connection just after their move is stored. The request's
// context is then cancelled, and everything the handler still reads or writes with it
// fails. These tests cancel the context at that moment and show what the table is left
// with: a close is one store, so the announcement that follows it (the reload, the
// festivity a duel was nested in, the "resolved" line) and the plan's own
// auto-completion must not depend on the request that made them still being there.

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// queryHook is the pool with a hook around one sqlc query: before runs ahead of the
// query, after once the database has answered it. A transaction begun from it is the
// pool's own.
type queryHook struct {
	pool          *pgxpool.Pool
	name          string
	before, after func()
	// beforeCtx is before with the context the query was sent on, for a test that
	// waits to see whether the request is still there.
	beforeCtx func(ctx context.Context)
	// inTx hooks the queries of a transaction begun from it too, which are otherwise the
	// pool's own and never seen.
	inTx bool
}

// hookedTx is a transaction whose queries run the hooks of the queryHook that began it.
type hookedTx struct {
	pgx.Tx

	hook *queryHook
}

func (t *hookedTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	defer t.hook.hooked(ctx, sql)()
	return t.Tx.Exec(ctx, sql, args...)
}

func (t *hookedTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	_ = t.hook.hooked(ctx, sql)
	return t.Tx.Query(ctx, sql, args...)
}

func (t *hookedTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	defer t.hook.hooked(ctx, sql)()
	return t.Tx.QueryRow(ctx, sql, args...)
}

func (q *queryHook) named(sql string) bool { return strings.Contains(sql, "-- name: "+q.name+" ") }

// hooked runs the hooks around one call of the named query: before now, after when the
// caller's function returns. It returns the function that does the after.
func (q *queryHook) hooked(ctx context.Context, sql string) (after func()) {
	if !q.named(sql) {
		return func() {}
	}
	if q.before != nil {
		q.before()
	}
	if q.beforeCtx != nil {
		q.beforeCtx(ctx)
	}
	if q.after == nil {
		return func() {}
	}
	return q.after
}

func (q *queryHook) Begin(ctx context.Context) (pgx.Tx, error) {
	tx, err := q.pool.Begin(ctx)
	if err != nil || !q.inTx {
		return tx, err
	}
	return &hookedTx{Tx: tx, hook: q}, nil
}

func (q *queryHook) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	defer q.hooked(ctx, sql)()
	return q.pool.Exec(ctx, sql, args...)
}

// Query runs the before hooks only: the rows are the caller's to close, so there is no
// moment after.
func (q *queryHook) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	_ = q.hooked(ctx, sql)
	return q.pool.Query(ctx, sql, args...)
}

func (q *queryHook) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	defer q.hooked(ctx, sql)()
	return q.pool.QueryRow(ctx, sql, args...)
}

// cancelAfterStore is a Queries whose request goes away the moment the named query has
// run, and the context that dies with it.
func cancelAfterStore(h *planLifecycle, query string) (context.Context, *dbgen.Queries) {
	ctx, cancel := context.WithCancel(context.Background())
	h.t.Cleanup(cancel)
	return ctx, dbgen.New(&queryHook{pool: h.pool, name: query, after: cancel})
}

// A festivity sits paused on its nested duel until the duel's close announces itself.
// Cancel the request right after the duel's result is stored: the festivity must still
// be freed, and the duel's "resolved" line posted, once. Before the fix the reload, the
// festivity's refresh and the log line all ran on the dead context, so the duel was
// resolved, nothing was said, and the festivity still named it as pending.
func TestClose_ADroppedRequestStillFreesTheFestivityPausedOnTheDuel(t *testing.T) {
	for _, tc := range []struct {
		name, query string
		close       func(ctx context.Context, h *planLifecycle, q *dbgen.Queries, duel *dbgen.Plan) error
	}{
		{"resolvePlan", "SetPlanResult", func(ctx context.Context, h *planLifecycle, q *dbgen.Queries, duel *dbgen.Plan) error {
			return resolvePlan(ctx, q, h.manager, duel, marOutcome)
		}},
		{
			"finalizePlanResolution",
			"SetPlanResultIfResolving",
			func(ctx context.Context, h *planLifecycle, q *dbgen.Queries, duel *dbgen.Plan) error {
				closed, err := finalizePlanResolution(ctx, q, h.manager, duel, marOutcome)
				if err == nil {
					assert.True(t, closed, "this call closed it")
				}
				return err
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 4)
			plan, duelID, _, _, _ := hfDuelOnFourPlayers(t, h)
			duel := planOf(t, h, duelID)
			require.Equal(t, model.PlanResolving, duel.Status, "the duel is mid-resolution")
			ctx, dropped := cancelAfterStore(h, tc.query)

			err := tc.close(ctx, h, dropped, duel)

			require.NoError(t, err)
			require.Error(t, ctx.Err(), "the request was dropped")
			assert.Equal(t, model.PlanResolved, planOf(t, h, duelID).Status, "stored")
			assert.Nil(t, hfChallengeState(t, h, plan.ID).PendingDuelPlanID, "the festivity is no longer paused on it")
			assert.Len(t, h.logBodies("plan.resolved.mar"), 1, "the duel's line was posted, once")
		})
	}
}

// The plans that store their own result (Exchange Courtiers' fair trade, Clandestinely
// Liaise) announce it through announcePlanResolved directly, so it must not depend on the
// request either.
func TestClose_ADroppedRequestStillAnnouncesAResultAPlanStoredItself(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	plan, duelID, _, _, _ := hfDuelOnFourPlayers(t, h)
	require.NoError(t, h.q.SetPlanResult(context.Background(),
		dbgen.SetPlanResultParams{ID: duelID, Result: storedPlanResult(marOutcome)}))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	announcePlanResolved(ctx, h.q, h.manager, *planOf(t, h, duelID), marOutcome)

	assert.Nil(t, hfChallengeState(t, h, plan.ID).PendingDuelPlanID, "the festivity is no longer paused on it")
	assert.Len(t, h.logBodies("plan.resolved.mar"), 1, "the duel's line was posted, once")
}

// A festivity left stranded anyway (the server stopped between the store and the
// refresh, or the refresh's own read failed) still reads as paused on a duel that is
// resolved. The server must ignore that duel, so a guest can act and the host can end
// the event: the first request to reach the festivity clears it.
func TestClose_AFestivityNamingAResolvedDuelIsNotPaused(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	ctx := context.Background()
	plan, duelID, hostIdx, _, g3 := hfDuelOnFourPlayers(t, h)

	// The duel's result is stored; nothing after it ran.
	require.NoError(
		t,
		h.q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: duelID, Result: storedPlanResult(marOutcome)}),
	)
	require.NotNil(t, hfChallengeState(t, h, plan.ID).PendingDuelPlanID, "stranded: still names the duel")

	code, body := h.post(g3, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "a guest acts again: %v", body)
	assert.Nil(t, hfChallengeState(t, h, plan.ID).PendingDuelPlanID, "and the resolved duel is cleared")
	hfFinishEvent(t, h, plan.ID, hostIdx)
}

// The last step of a plan commits, and the request is dropped before its own tail has
// run. The plan must still close: it is finished, and waiting on the preparer to press
// Complete for a step nothing owes would be a stall nobody can explain.
func TestClose_ADroppedRequestStillClosesAPlanItsLastStepFinished(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, actorIdx, margs, shelter := srMarWithBothSteps(t, h)
	code, body := h.post(actorIdx, srPath(planID, "break-target"), map[string]any{"marginalia_id": margs[0]})
	require.Equalf(t, http.StatusOK, code, "break-target: %v", body)
	require.Equal(t, model.PlanResolving, planOf(t, h, planID).Status, "hide-source is still owed")

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	req := httptest.NewRequestWithContext(ctx, http.MethodPost, srPath(planID, "hide-source"),
		strings.NewReader(`{"secret_asset_id":`+strconv.FormatInt(shelter, 10)+`}`))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[actorIdx]})
	rec := &cancelOnAnswer{ResponseRecorder: httptest.NewRecorder(), cancel: cancel}
	h.router.ServeHTTP(rec, req)

	require.Equalf(t, http.StatusOK, rec.Code, "the step landed: %s", rec.Body)
	require.Error(t, ctx.Err(), "and then the request was dropped")
	assert.Equal(t, model.PlanResolved, planOf(t, h, planID).Status, "the plan closed anyway")
	assert.Len(t, h.logBodies("plan.resolved.mar"), 1, "and said so, once")
}

// cancelOnAnswer drops the request as its answer is written: the step's own write has
// committed by then, and what a handler does after it runs on a dead request.
type cancelOnAnswer struct {
	*httptest.ResponseRecorder

	cancel context.CancelFunc
}

func (c *cancelOnAnswer) WriteHeader(code int) {
	c.ResponseRecorder.WriteHeader(code)
	c.cancel()
}

// A question out stops Seek Answers' forfeit of a step as it stops the step itself:
// the pause is checked on the locked row. Before it was pinned, removing the check left
// every test green.
func TestRoutesLock_SeekAnswers_QuestionBesideForfeit_StopsIt(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 3)
	saDestroyAllResources(t, h)
	h.makeChoice(plan.ID, "make", []string{"break_resource", "ask_question"})
	targetID := h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID

	out := raceHeld(t, h, plan.ID,
		srCall(h, prepIdx, plan.ID, "ask-question",
			map[string]any{"target_id": targetID, "question": "Who paid the garrison?"}),
		srCall(h, prepIdx, plan.ID, "seek-forfeit-step", map[string]any{"step": "break_resource"}),
	)

	require.Equalf(t, http.StatusOK, out[0].code, "ask-question: %v", out[0].body)
	assert.Equalf(t, http.StatusConflict, out[1].code, "the forfeit while the question is out: %v", out[1].body)
	assert.Zero(t, h.resolutionData(plan.ID).SeekAnswers.BreakResourceDone, "nothing was discharged")
	assert.Zero(t, h.count(`SELECT count(*) FROM scene_posts WHERE body LIKE '%forfeited.'`), "and nothing was said")
}

// Two requests close a plan at once: both pass the first look (it is resolving), and
// the plan row decides. The loser answers 409 and announces nothing. The other close
// is made by a hook, the instant before this request's own store, so the order is not
// left to the scheduler.
func TestComplete_TheLoserOfACloseAnswers409AndAnnouncesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	saPinKnowledgeRank(t, h, plan.PreparerID, 2)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	roll := chCastRoll(t, h, plan.ID)
	h.forceRoll(roll.ID, "make", roll.Difficulty)
	for range 2 { // rank 2, no invocations: a budget of two options
		code, body := chMakeStep(h, plan.ID, "echo_present", 0, 0)
		require.Equalf(t, http.StatusOK, code, "make-step: %v", body)
	}

	other := false
	hook := &queryHook{pool: h.pool, name: "SetPlanResultIfResolving", before: func() {
		// The other request's close, landing first.
		require.NoError(t, h.q.SetPlanResult(context.Background(),
			dbgen.SetPlanResultParams{ID: plan.ID, Result: storedPlanResult("make")}))
		other = true
	}}
	router := mountedRouter(&db.Store{Pool: h.pool, Q: dbgen.New(hook)}, h.manager)
	req := httptest.NewRequestWithContext(t.Context(), http.MethodPost,
		"/api/plans/"+strconv.FormatInt(plan.ID, 10)+"/complete", nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[h.preparerIdxFor(plan.ID)]})
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	require.Truef(t, other, "the other close landed first, so this tests nothing otherwise: %d %s", rec.Code, rec.Body)
	assert.Equalf(t, http.StatusConflict, rec.Code, "the loser is told it is already closed: %s", rec.Body)
	assert.Empty(t, h.logBodies("plan.resolved.make"), "and announces nothing: the winner's request does that")
}
