package handler

// handler/plan_lock.go — the one transaction a plan route runs in when the same
// player (a double tap, a retry after a slow response, two forms on screen at once)
// can send two requests that overlap.
//
// A route that reads the plan, changes resolution_data and saves it with no lock
// between lets both requests pass the same guard ("this step has not run yet") on
// the same copy: a step applies twice (an asset torn twice, a die minted twice) or
// the later save drops the other's step, so the plan is never finished. Under the
// plan's row lock the second request waits, re-reads, and sees what the first did.

import (
	"context"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// updatePlanLocked runs change on the plan's state under its row lock and saves it
// in the same transaction. change decides from the locked copy, so two requests
// on one plan run one after the other and the second sees what the first did: a
// pick can't be spent twice, a question can't be both answered and vetoed, a
// question asked can't save over a truth declared beside it, the dice can't be
// cast twice, a break can't tear a second marginalia, and a refused request leaves
// nothing behind. Everything the route writes or announces goes through tx, never
// the outer deps (broadcast_after_commit_test.go): the events wait for the commit
// and are dropped with a rollback.
//
// Re-check, inside change, every guard the route checked before calling this: the
// copy outside is only for answering early, and the locked one is the authority.
// change gets the locked plan too; the caller's own copy may be stale.
//
// Lock order: the plan row first. A route that also needs another row lock (the
// game's, a war's) takes it after this, as the Host Festivity routes do.
func updatePlanLocked(
	ctx context.Context,
	deps *PlanDeps,
	planID int64,
	change func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) error,
) error {
	return deps.InTx(ctx, func(tx *PlanDeps) error {
		plan, err := tx.Q.LockPlanForUpdate(ctx, planID)
		if err != nil {
			return fmt.Errorf("lock plan: %w", err)
		}
		if plan.Status != model.PlanResolving {
			return httpErr(http.StatusConflict, "plan is not in resolving status")
		}
		resData := loadResolutionData(plan.ResolutionData)
		if err := change(tx, &plan, &resData); err != nil {
			return err
		}
		return saveResolutionData(ctx, tx.Q, planID, resData)
	})
}
