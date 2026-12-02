package handler

// handler/plan_host_festivity_lock.go — the one transaction every Host Festivity
// route that changes the festivity's state runs in.
//
// Host Festivity is phaseless: guests roll, choose, insist and challenge as they
// please, and each route used to load the plan's resolution_data, edit it and save
// the whole blob back with nothing stopping another request doing the same at the
// same time. The second save kept only its own edit, and its effects (a rumor, a
// peer, a duel) had been decided on a stale copy. The shape that fixes it is the
// one Propose Decree's joins and Propose Duel's bouts use (plan-write-races):
//
//  1. begin one transaction (deps.InTx) and take the plan's row lock first
//     (LockPlanForUpdate: FOR NO KEY UPDATE, so foreign-key inserts are not held up
//     and `games` is never locked);
//  2. decide everything from the locked row, through the transaction's queries:
//     whose turn it is, every guard, the board the availability answers are
//     computed from;
//  3. write every effect in the same transaction, so a refused or losing request
//     rolls back whole;
//  4. announce only after the commit.
//
// Step 4 is the awkward one, because the helpers a route calls (break an asset,
// take one, post to the log) write a row and announce it in one function.
// hfRunLocked hands the closure a PlanDeps whose Manager keeps what it is sent
// (hub.Held) and sends it once the transaction has committed. The log rows those
// helpers write are inserted inside the transaction, so a refused request leaves
// none behind; their broadcasts go out with everything else after the commit.
//
// Lock order: the plan row, then asset rows. Nothing here locks an asset row
// itself, and nothing locks `games`.
//
// Nothing inside the closure may use the outer deps (deps.Q, or a helper that
// takes the pool): a second connection while the plan row is held can wait on the
// lock this transaction holds. It must not call deps.InTx either (the nested one
// would open a separate transaction on the pool, not a savepoint).

import (
	"context"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// hfTx is what a route's transaction closure works with. Everything on it is
// the locked row's, read after the lock was taken.
type hfTx struct {
	// deps is on the transaction's queries, with broadcasts held until commit.
	deps *PlanDeps
	// plan is the plan row as locked, not the copy requirePlanForExtraRoute read.
	plan *dbgen.Plan
	// resData is the plan's state as locked; state is its festivity part.
	resData ResolutionData
	state   *gamepkg.FestivityResolutionData
}

// hfRunLocked runs fn in one transaction that begins by locking the festivity plan
// row. A non-nil error from fn rolls everything back: return an *httpError for a
// refusal (respondHTTPErr answers it) and anything else for a failure. Events fn's
// helpers broadcast are sent after the commit, and dropped on a rollback.
//
// If the commit itself fails nothing has been announced; if the commit succeeded
// but the caller's own later steps fail (the route's broadcasts, the roll's stage
// advance), the festivity is saved and the table learns of it on its next fetch.
func hfRunLocked(ctx context.Context, deps *PlanDeps, planID int64, fn func(tx *hfTx) error) error {
	held := deps.Manager.Hold()
	err := deps.InTx(ctx, func(q *dbgen.Queries) error {
		locked, err := q.LockPlanForUpdate(ctx, planID)
		if err != nil {
			return fmt.Errorf("lock plan: %w", err)
		}
		resData := loadResolutionData(locked.ResolutionData)
		return fn(&hfTx{
			deps:    &PlanDeps{Store: deps.WithQ(q), Manager: held.Manager()},
			plan:    &locked,
			resData: resData,
			state:   resData.EnsureFestivity(),
		})
	})
	if err != nil {
		held.Discard()
		return err
	}
	held.Release()
	return nil
}

// requireResolving refuses a plan that is no longer resolving, on the locked row:
// the festivity may have ended between the access check and the lock.
func (tx *hfTx) requireResolving(msg string) error {
	if tx.plan.Status != model.PlanResolving {
		return httpErr(http.StatusConflict, msg)
	}
	return nil
}

// save writes the festivity's state with its availability answers recomputed from
// the board as this transaction sees it, including its own writes.
func (tx *hfTx) save(ctx context.Context) error {
	return saveFestivity(ctx, tx.deps.Q, tx.plan, tx.resData)
}
