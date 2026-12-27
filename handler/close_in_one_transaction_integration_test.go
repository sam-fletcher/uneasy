//go:build integration

package handler

// A move that finishes a plan closes it in the move's own transaction. These tests stop
// the server between the steps the move used to be (the choice and the close, the last
// bout and its roll) and show the plan is whole or untouched, never finished-but-open.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// applyAutoChoiceOnRollQ is applyAutoChoiceOnRoll as finalizeRoll runs it: in a
// transaction of its own on a pool-backed q, with what a close owes the table
// announced after the commit. For tests that put a roll's outcome in by hand.
func applyAutoChoiceOnRollQ(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, roll *dbgen.DiceRoll) error {
	deps := &PlanDeps{Store: &db.Store{Q: q}, Manager: manager}
	var closed *dbgen.Plan
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		var inErr error
		closed, inErr = applyAutoChoiceOnRoll(ctx, tx, roll)
		return inErr
	})
	if err == nil && closed != nil {
		afterPlanClosed(ctx, deps, closed)
	}
	return err
}

// ── stopping the server at a statement ───────────────────────────────────────

// errServerStopped is what a statement that never ran looks like to the move that sent it.
var errServerStopped = errors.New("the server stopped here")

// anyWrite, as a stopAt's query, matches every statement that writes a row, so a test
// can stop a move at its first write, then its second, and so on.
const anyWrite = "*"

// anyStatement matches every statement, for a sweep that stops a move at each in turn
// (with pass).
const anyStatement = "**"

var writeStatement = regexp.MustCompile(`(?m)^\s*(INSERT INTO|UPDATE|DELETE FROM)\b`)

// stopAt is a database on which the named query fails once armed: what a server that
// stops (a deploy, a crash) at that moment looks like to the move running through it. The
// statement never lands, the request fails, and a transaction it was in rolls back with it;
// anything the move had already committed stays committed, which is what strands a plan.
//
// onTx and onPool say where the query is stopped: the transaction a move runs in, or the
// pool the steps after it run on.
type stopAt struct {
	pool         *pgxpool.Pool
	query        string
	onTx, onPool bool
	// inSavepoint restricts the stop to statements in a savepoint of the move's transaction
	// (with onTx), for a statement the move also runs outside it.
	inSavepoint bool
	// poison makes a stop in the transaction what a real database error is: the statement
	// fails and Postgres refuses every later one until the rollback ("current transaction is
	// aborted"). Without it the stop is a clean refusal the move can step past.
	poison bool
	// pass lets this many matching statements through after arming before the next one is
	// stopped: a move that runs the same statement more than once (the log's posts) is stopped
	// at the n-th, not the first.
	pass  atomic.Int32
	armed atomic.Bool
	hits  atomic.Int32
	// once stops one statement only: what the move runs after it goes through.
	once bool
}

func newStopAt(h *planLifecycle, query string, onTx, onPool bool) *stopAt {
	return &stopAt{pool: h.pool, query: query, onTx: onTx, onPool: onPool}
}

func (s *stopAt) stops(sql string, inTx bool) error {
	matches := strings.Contains(sql, "-- name: "+s.query+" ")
	if s.query == anyWrite {
		matches = writeStatement.MatchString(sql)
	}
	if s.query == anyStatement {
		matches = true
	}
	if !s.armed.Load() || !matches || (s.once && s.hits.Load() > 0) {
		return nil
	}
	if (inTx && !s.onTx) || (!inTx && !s.onPool) {
		return nil
	}
	if s.pass.Load() > 0 {
		s.pass.Add(-1)
		return nil
	}
	s.hits.Add(1)
	return errServerStopped
}

func (s *stopAt) Begin(ctx context.Context) (pgx.Tx, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	return &stopTx{Tx: tx, s: s}, nil
}

func (s *stopAt) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	if err := s.stops(sql, false); err != nil {
		return pgconn.CommandTag{}, err
	}
	return s.pool.Exec(ctx, sql, args...)
}

func (s *stopAt) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if err := s.stops(sql, false); err != nil {
		return nil, err
	}
	return s.pool.Query(ctx, sql, args...)
}

func (s *stopAt) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if err := s.stops(sql, false); err != nil {
		return errRow{err}
	}
	return s.pool.QueryRow(ctx, sql, args...)
}

// stoppedBatch is stop over each statement of a batch. The first it refuses fails
// the whole batch, as nothing after a failed statement runs. Every database wrapper
// here needs a SendBatch: a batch reaches the database through none of Exec, Query
// and QueryRow, so one without it is slipped past (an embedded pgx.Tx promotes its own).
func stoppedBatch(b *pgx.Batch, stop func(sql string) error) error {
	for _, q := range b.QueuedQueries {
		if err := stop(q.SQL); err != nil {
			return err
		}
	}
	return nil
}

func (s *stopAt) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	if err := stoppedBatch(b, func(sql string) error { return s.stops(sql, false) }); err != nil {
		return pgx.FailedBatchResults(b, err)
	}
	return s.pool.SendBatch(ctx, b)
}

type stopTx struct {
	pgx.Tx

	s         *stopAt
	savepoint bool
}

// Begin is a savepoint of the transaction, stopped like the rest of it. Without this the
// embedded Tx's Begin would hand back a bare one, and nothing inside it could be stopped.
func (t *stopTx) Begin(ctx context.Context) (pgx.Tx, error) {
	tx, err := t.Tx.Begin(ctx)
	if err != nil {
		return nil, err
	}
	return &stopTx{Tx: tx, s: t.s, savepoint: true}, nil
}

func (t *stopTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	if err := t.stopped(ctx, sql); err != nil {
		return pgconn.CommandTag{}, err
	}
	return t.Tx.Exec(ctx, sql, args...)
}

func (t *stopTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if err := t.stopped(ctx, sql); err != nil {
		return nil, err
	}
	return t.Tx.Query(ctx, sql, args...)
}

func (t *stopTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if err := t.stopped(ctx, sql); err != nil {
		return errRow{err}
	}
	return t.Tx.QueryRow(ctx, sql, args...)
}

func (t *stopTx) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	if err := stoppedBatch(b, func(sql string) error { return t.stopped(ctx, sql) }); err != nil {
		return pgx.FailedBatchResults(b, err)
	}
	return t.Tx.SendBatch(ctx, b)
}

// stopped is stops, in the transaction, poisoning it first when the stop asks for that.
func (t *stopTx) stopped(ctx context.Context, sql string) error {
	if t.s.inSavepoint && !t.savepoint {
		return nil
	}
	err := t.s.stops(sql, true)
	if err != nil && t.s.poison {
		_, _ = t.Tx.Exec(ctx, "SELECT 1/0")
	}
	return err
}

type errRow struct{ err error }

func (r errRow) Scan(...any) error { return r.err }

// stoppedRouter is the real route table over a database that stops at s.
func stoppedRouter(h *planLifecycle, s *stopAt) http.Handler {
	r := chi.NewRouter()
	Mount(r, RouteConfig{Store: &db.Store{Pool: h.pool, Q: dbgen.New(s)}, Manager: h.manager})
	return r
}

// postVia is h.post through another router, as players[idx].
func postVia(
	t *testing.T,
	h *planLifecycle,
	router http.Handler,
	idx int,
	path string,
	body any,
) (int, map[string]any) {
	t.Helper()
	raw, err := json.Marshal(body)
	require.NoError(t, err)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[idx]})
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// systemPosts counts the action-log posts of one system code.
func systemPosts(t *testing.T, h *planLifecycle, code string) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM scene_posts WHERE game_id = $1 AND system_code = $2`, h.tg.Game.ID, code).Scan(&n))
	return n
}

// logBodies is the action log's lines, oldest first.
func logBodiesInOrder(t *testing.T, h *planLifecycle) []string {
	t.Helper()
	rows, err := h.pool.Query(context.Background(),
		`SELECT body FROM scene_posts WHERE game_id = $1 AND system_code IS NOT NULL ORDER BY id`, h.tg.Game.ID)
	require.NoError(t, err)
	defer rows.Close()
	var out []string
	for rows.Next() {
		var b string
		require.NoError(t, rows.Scan(&b))
		out = append(out, b)
	}
	require.NoError(t, rows.Err())
	return out
}

// indexOfLine is the position of the first line containing text, or -1.
func indexOfLine(lines []string, text string) int {
	for i, l := range lines {
		if strings.Contains(l, text) {
			return i
		}
	}
	return -1
}

// ── the choice and the close ─────────────────────────────────────────────────

// A duel's claim ends the duel. The server stops after the choice is saved and before the
// plan is closed: the plan must be wholly done or untouched. Before, the choice was committed
// and the close was a step of its own, so the stop left the duel done and still resolving, with no
// Complete button anywhere: nobody could finish it, and a festivity around it stayed paused.
func TestCloseInOneTransaction_ADuelsClaimAndItsCloseAreOneMove(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx0 := h.focusPlayerIdx()
	targIdx := (prepIdx0 + 1) % 5
	prepA := h.seedPeer(prepIdx0, "Preparer stake")
	targPeer := h.seedPeer(targIdx, "Target stake")
	planID, _ := seedDuelToRollPinned(t, h, targIdx,
		[]int64{prepA}, []int64{targPeer}, targetSweepsPrep, targetSweepsTarg)
	claim := map[string]any{"result": "mar", "choices": []string{strconv.FormatInt(prepA, 10)}}
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/make-choice"

	stop := newStopAt(h, "SetPlanResultIfResolving", true, true)
	stop.armed.Store(true)
	code, _ := postVia(t, h, stoppedRouter(h, stop), targIdx, path, claim)
	require.Equal(t, int32(1), stop.hits.Load(), "the move reached the close and was stopped there")
	require.Equal(t, http.StatusInternalServerError, code)

	status, _ := planStatusOf(t, h, planID)
	assert.Equal(t, model.PlanResolving, status, "the plan is untouched, not finished and open")
	assert.False(t, committed(h, planID), "and so is the choice: nothing of the move was kept")
	got, err := h.q.GetAssetByID(context.Background(), prepA)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[prepIdx0].ID, got.OwnerID, "the stake did not change hands")
	assert.Zero(t, systemPosts(t, h, "plan.resolved.mar"), "nothing was announced")

	// The retry is the move itself, and it works.
	stop.armed.Store(false)
	code, body := postVia(t, h, stoppedRouter(h, stop), targIdx, path, claim)
	require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
	assert.Equal(t, true, body["resolved"])
	status, result := planStatusOf(t, h, planID)
	assert.Equal(t, model.PlanResolved, status)
	assert.Equal(t, "mar", result)
	got, err = h.q.GetAssetByID(context.Background(), prepA)
	require.NoError(t, err)
	assert.Equal(t, h.tg.Players[targIdx].ID, got.OwnerID, "the stake changed hands, once")
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"), "and the plan is announced once")
}

// The same for a plan that closes after any of its sub-steps, not only a choice: Seek Answers'
// last step is a truth, saved by updatePlanLocked, and the close follows it in the same move.
func TestCloseInOneTransaction_ALastSubStepAndItsCloseAreOneMove(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, preparerIdx, _ := saPrepareToRoll(t, h, "make", 1)
	h.makeChoice(plan.ID, "make", []string{"declare_truth"})
	path := "/api/plans/" + strconv.FormatInt(plan.ID, 10) + "/declare-truth"

	stop := newStopAt(h, "SetPlanResultIfResolving", true, true)
	stop.armed.Store(true)
	code, _ := postVia(
		t,
		h,
		stoppedRouter(h, stop),
		preparerIdx,
		path,
		map[string]any{"text": "The crown is bankrupt."},
	)
	require.Equal(t, http.StatusInternalServerError, code)
	require.Equal(t, int32(1), stop.hits.Load())

	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, plan.ID).Status)
	assert.Zero(t, loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData).SeekAnswers.DeclareTruthDone,
		"the step is not half kept: the truth is not counted")
	truths, err := h.q.ListTruths(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	for _, truth := range truths {
		assert.NotEqual(t, "The crown is bankrupt.", truth.Text, "the truth was not written")
	}

	stop.armed.Store(false)
	code, body := postVia(
		t,
		h,
		stoppedRouter(h, stop),
		preparerIdx,
		path,
		map[string]any{"text": "The crown is bankrupt."},
	)
	require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, plan.ID).Status)
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"))
}

// ── the last bout and its roll ───────────────────────────────────────────────

// The last bout creates the duel's final roll and resolves it. The server stops after the bout
// and the roll are created and before the roll is resolved: the whole bout must be undone, and the
// retry is the bout. Before, the bout and the roll were committed and the roll was resolved in a step
// of its own, so the stop left a roll with every die faced and nobody named to act on it: a retry
// of the bout, make-choice and /complete all answered 409.
func TestCloseInOneTransaction_TheLastBoutAndItsRollAreOneMove(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	prepIdx0 := h.focusPlayerIdx()
	targIdx := (prepIdx0 + 1) % 5
	prepPeer := h.seedPeer(prepIdx0, "Preparer stake")
	targPeer := h.seedPeer(targIdx, "Target stake")
	planID, prepIdx := seedDuelToBouts(t, h, targIdx, []int64{prepPeer}, []int64{targPeer})
	pinDuelDice(t, h, planID, prepIdx, targIdx, targetSweepsPrep, targetSweepsTarg)
	initIdx := idxOfPlayer(t, h, duelInitiative(t, h, planID))
	respIdx := prepIdx
	if initIdx == prepIdx {
		respIdx = targIdx
	}
	code, body := h.post(initIdx, duelRoute(planID, "bout-declare"), map[string]any{
		"stake_id":    firstUnresolvedStakeID(t, h, planID, h.tg.Players[initIdx].ID),
		"declaration": "high",
	})
	require.Equalf(t, http.StatusOK, code, "bout-declare: %v", body)
	respond := map[string]any{"stake_id": firstUnresolvedStakeID(t, h, planID, h.tg.Players[respIdx].ID)}
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
	mark := len(eventTypes(t, frames()))

	stop := newStopAt(h, "ResolveDiceRoll", true, true)
	stop.armed.Store(true)
	code, _ = postVia(t, h, stoppedRouter(h, stop), respIdx, duelRoute(planID, "bout-respond"), respond)
	require.Equal(t, int32(1), stop.hits.Load(), "the move reached the roll's resolution and was stopped there")
	require.Equal(t, http.StatusInternalServerError, code)

	_, err := h.q.GetDiceRollByPlanID(context.Background(), &planID)
	require.ErrorIs(t, err, pgx.ErrNoRows, "no final roll was left behind")
	latest, err := h.q.GetLatestDuelBout(context.Background(), planID)
	require.NoError(t, err)
	assert.False(t, latest.ResolvedAt.Valid, "the bout is still waiting for its responder")
	assert.Equal(t, duelPhaseBouts, h.resolutionData(planID).Duel.Phase, "the duel is still in its bouts")
	assert.Equal(t, 1, firstStakeCount(t, h, planID, h.tg.Players[respIdx].ID), "the responder's stake is still open")
	for _, ev := range eventTypes(t, frames())[mark:] {
		assert.NotContains(t,
			[]string{model.EventRollCreated, model.EventDuelBoutsComplete, model.EventRollResolved,
				model.EventDuelBoutResolved, model.EventPlanResolved},
			ev, "an event of the stopped bout went out")
	}

	stop.armed.Store(false)
	code, body = postVia(t, h, stoppedRouter(h, stop), respIdx, duelRoute(planID, "bout-respond"), respond)
	require.Equalf(t, http.StatusOK, code, "the retry: %v", body)
	assert.Equal(t, true, body["bouts_complete"])
	roll, err := h.q.GetDiceRollByPlanID(context.Background(), &planID)
	require.NoError(t, err)
	assert.Equal(t, "resolved", roll.Stage)
	require.NotNil(t, roll.Outcome)
	assert.Equal(t, 1, systemPosts(t, h, "roll.resolved"), "the roll is announced once")
}

// A duel nested in a festivity whose last bout closes it by itself (a make whose claim is forced: the
// preparer's budget covers the one stake the target put up). The bout's transaction commits the close, and
// the request then frees the festivity the duel paused, in a transaction of its own: the festivity must not
// still name the duel once the last bout has answered. Dropping that step leaves it paused until some later
// guest's action finds the duel over.
func TestCloseInOneTransaction_TheLastBoutThatClosesAFestivitysDuelFreesTheFestivity(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	fest, duel, _, _, _, _, bystander := festivityDuelAtItsClaim(t, h, true, 1, 1, 4)

	assert.Equal(t, model.PlanResolved, planOf(t, h, duel).Status, "the last bout's roll closed the duel itself")
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"), "and announced it")
	assert.Nil(t, hfChallengeState(t, h, fest).PendingDuelPlanID,
		"the festivity was freed by the bout that closed the duel, not left for a guest's next action")
	code, body := hfOptOutCall(h, bystander, fest)()
	require.Equalf(t, http.StatusOK, code, "a guest can act: %v", body)
}

// firstStakeCount is how many unresolved stakes the player still has on the duel.
func firstStakeCount(t *testing.T, h *planLifecycle, planID, playerID int64) int {
	t.Helper()
	var n int
	require.NoError(t, h.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM duel_staked_assets WHERE plan_id = $1 AND player_id = $2 AND NOT is_resolved`,
		planID, playerID).Scan(&n))
	return n
}

// ── a roll whose outcome applies itself ──────────────────────────────────────

// spRollToSettle is a Spread Propaganda plan's roll with its difficulty at 0, so it makes: a made Spread
// Propaganda has one option, which applies itself when the dice land (ForcedChoicer).
func spRollToSettle(t *testing.T, h *planLifecycle) (dbgen.Plan, dbgen.DiceRoll) {
	t.Helper()
	plan, _ := spPrepared(t, h)
	roll := h.resolveAndCast(plan.ID)
	require.NotNil(t, roll)
	zero := int16(0)
	require.NoError(t, h.q.SetDiceRollAdjustedDifficulty(context.Background(),
		dbgen.SetDiceRollAdjustedDifficultyParams{ID: roll.ID, AdjustedDifficulty: &zero}))
	fresh, err := h.q.GetDiceRollByID(context.Background(), roll.ID)
	require.NoError(t, err)
	return plan, fresh
}

// The server stops after the roll's result is stored and before the outcome it fixes is applied to the
// plan. The roll must be left as it was, open, so the next tap that finds everyone ready settles it
// again from the start. Before, the roll was resolved with its outcome applied to nothing (the plan
// never learnt it had made) and nothing came back to it.
func TestCloseInOneTransaction_ARollAndTheOutcomeItAppliesAreOneMove(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, roll := spRollToSettle(t, h)

	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
	mark := len(eventTypes(t, frames()))
	stop := newStopAt(h, "SetPlanResolutionData", true, true)
	stop.armed.Store(true)
	err := finalizeRoll(ctx, dbgen.New(stop), h.manager, &roll)
	require.ErrorIs(t, err, errServerStopped)
	require.Equal(t, int32(1), stop.hits.Load())
	assert.Empty(t, eventTypes(t, frames())[mark:], "nothing of the stopped settling was announced")

	after, err := h.q.GetDiceRollByID(ctx, roll.ID)
	require.NoError(t, err)
	assert.False(t, after.ResolvedAt.Valid, "the roll is still open")
	assert.Nil(t, after.Outcome)
	assert.Zero(t, systemPosts(t, h, "roll.resolved"), "and nothing was said about it")
	assert.False(t, committed(h, plan.ID), "the plan is as it was")

	stop.armed.Store(false)
	require.NoError(t, finalizeRoll(ctx, dbgen.New(stop), h.manager, &roll), "the retry")
	after, err = h.q.GetDiceRollByID(ctx, roll.ID)
	require.NoError(t, err)
	require.NotNil(t, after.Outcome)
	assert.Equal(t, "make", *after.Outcome)
	assert.True(t, h.resolutionData(plan.ID).ChoiceAutoApplied, "the outcome applied itself")
	assert.Equal(t, 1, systemPosts(t, h, "roll.resolved"))
}

// Two requests that each find everyone ready settle the roll once: the second waits for the plan's
// lock and finds the roll resolved. Before, both rolled the dice, and the roll's line was posted twice.
func TestCloseInOneTransaction_TwoRequestsSettleARollOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, roll := spRollToSettle(t, h)

	release := holdPlanLock(t, h, plan.ID)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Go(func() {
			r := roll
			errs[i] = finalizeRoll(ctx, h.q, h.manager, &r)
		})
		waitForBlockedWriters(t, h, i+1)
	}
	release()
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1])
	assert.Equal(t, 1, systemPosts(t, h, "roll.resolved"), "the roll's line once")
	assert.Equal(t, "make", func() string {
		after, err := h.q.GetDiceRollByID(ctx, roll.ID)
		require.NoError(t, err)
		require.NotNil(t, after.Outcome)
		return *after.Outcome
	}())
}

// ── the last step sent twice ─────────────────────────────────────────────────

// A Spread Rumors mar's break and hide, sent at once, are both owed and each can be the last. The plan is
// closed by whichever lands last, in its own transaction, and said once.
func TestCloseInOneTransaction_TheLastStepSentTwiceClosesOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, actorIdx, marginalia, shelter := srMarWithBothSteps(t, h)
	secret := h.seedSecret(shelter, actorIdx, "A debt to the bank.")
	_ = secret

	res := raceHeld(
		t,
		h,
		planID,
		srCall(h, actorIdx, planID, "break-target", map[string]any{"marginalia_id": marginalia[0]}),
		srCall(
			h,
			actorIdx,
			planID,
			"hide-source",
			map[string]any{"secret_asset_id": shelter, "text": "A debt to the bank."},
		),
	)
	for _, r := range res {
		require.Equalf(t, http.StatusOK, r.code, "both steps land: %v", r.body)
	}
	status, _ := planStatusOf(t, h, planID)
	assert.Equal(t, model.PlanResolved, status)
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"), "one close, one line")
}

// ── after the commit ─────────────────────────────────────────────────────────

// The server stops just after a duel's close commits, before the festivity it was nested in is freed.
// The database is whole (the duel is resolved and announced); the festivity still names it, and its own
// checks free it at the next guest's action, as they always did for a stop after the store.
func TestCloseInOneTransaction_AStopJustAfterTheCommitLeavesTheFestivityToFreeItself(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	fest, duel, _, targ, prepStakes, _, bystander := festivityDuelAtItsClaim(t, h, false, 2, 1, 5)

	stop := newStopAt(h, "ListPlansByGame", false, true)
	armAfterCommit := func() error { stop.armed.Store(true); return nil }
	failTxAfterCallback.Store(&armAfterCommit)
	code, body := postVia(t, h, stoppedRouter(h, stop), targ, duelRoute(duel, "make-choice"),
		map[string]any{"result": "mar", "choices": []string{strconv.FormatInt(prepStakes[0], 10)}})
	failTxAfterCallback.Store(nil)
	require.Equalf(t, http.StatusOK, code, "the claim stood: %v", body)
	require.Positive(t, stop.hits.Load(), "the hand-off was stopped")

	assert.Equal(t, model.PlanResolved, planOf(t, h, duel).Status, "the duel is resolved")
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.mar"), "and announced")
	require.NotNil(t, hfChallengeState(t, h, fest).PendingDuelPlanID, "the festivity still names the duel")

	code, body = hfOptOutCall(h, bystander, fest)()
	require.Equalf(t, http.StatusOK, code, "a guest can act: %v", body)
	assert.Nil(t, hfChallengeState(t, h, fest).PendingDuelPlanID, "and the festivity is free")
}

// ── what the table reads ─────────────────────────────────────────────────────

// The action log reads as it always has: a step's own line comes before the plan's "resolved" line, and the
// plan's closing line says what comes next once the duel it was nested in is no longer the thing the table is
// playing.
func TestCloseInOneTransaction_TheLogReadsInTheOrderItAlwaysDid(t *testing.T) {
	t.Run("a step's own line, then the plan resolved", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		plan, preparerIdx, _ := saPrepareToRoll(t, h, "make", 1)
		h.makeChoice(plan.ID, "make", []string{"declare_truth"})
		code, body := h.post(preparerIdx, "/api/plans/"+strconv.FormatInt(plan.ID, 10)+"/declare-truth",
			map[string]any{"text": "The crown is bankrupt."})
		require.Equalf(t, http.StatusOK, code, "%v", body)
		lines := logBodiesInOrder(t, h)
		declared, resolved := indexOfLine(lines, "declared a truth"), indexOfLine(lines, "Seek Answers succeeded. Next")
		require.GreaterOrEqual(t, declared, 0, "%v", lines)
		require.GreaterOrEqual(t, resolved, 0, "%v", lines)
		assert.Less(t, declared, resolved)
	})

	t.Run("a duel in a festivity: the effects, then resolved, then what comes next", func(t *testing.T) {
		h := newPlanLifecycle(t, 4)
		_, duel, _, targ, prepStakes, _, _ := festivityDuelAtItsClaim(t, h, false, 2, 1, 5)
		code, body := h.post(targ, duelRoute(duel, "make-choice"),
			map[string]any{"result": "mar", "choices": []string{strconv.FormatInt(prepStakes[0], 10)}})
		require.Equalf(t, http.StatusOK, code, "%v", body)
		lines := logBodiesInOrder(t, h)
		rolled, won := indexOfLine(lines, "rolled"), indexOfLine(lines, "won the duel")
		resolved := indexOfLine(lines, "Propose Duel marred.")
		require.GreaterOrEqual(t, rolled, 0, "%v", lines)
		require.GreaterOrEqual(t, won, 0, "%v", lines)
		require.GreaterOrEqual(t, resolved, 0, "%v", lines)
		assert.Less(t, rolled, won)
		assert.Less(t, won, resolved)
		assert.Contains(t, lines[resolved], "Next: ", "the closing line names who acts next")
		assert.Contains(t, lines[resolved], "take their turn at the festivity", "the festivity the duel paused")
	})
}

// Closing a plan that is no longer resolving closes nothing and is no error: the
// request that lost the race to close it must not answer 500.
func TestSetPlanResultIfResolving_AnAlreadyClosedPlanIsNotAFailure(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	plan := h.pendingPlanOnRow(0, model.PlanSeekAnswers, 0)
	h.setPlanStatus(plan.ID, model.PlanResolving)
	outcome := makeOutcome
	arg := dbgen.SetPlanResultIfResolvingParams{ID: plan.ID, Result: &outcome}

	closed, err := setPlanResultIfResolving(context.Background(), h.q, arg)
	require.NoError(t, err)
	require.NotNil(t, closed)
	assert.Equal(t, model.PlanResolved, closed.Status)

	closed, err = setPlanResultIfResolving(context.Background(), h.q, arg)
	require.NoError(t, err)
	assert.Nil(t, closed)
}
