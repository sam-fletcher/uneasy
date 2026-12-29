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
//
// The rule for every move, whether it runs here or in a transaction of its own (Host
// Festivity's, Liaise's, a war's): decide nothing until the row that decides is locked,
// check again on the locked row, write the state, its effects, its log lines and any
// close through the transaction, and announce only after the commit.
//
// Lock order: the plan's row, then assets by id (LockAssetsByIDs), then marginalia. Every
// tear locks its asset first (breakAssetWrites), so a move that holds an asset sees any
// tear made meanwhile. A move that checks an asset and then changes it takes the lock and
// reads the row from it.
//
//   - A move in a war under way locks the war's row where a plan's move locks the plan.
//   - Preparing a plan, passing focus and refreshing lock the game's row (commitStepFive).
//     A Make Demands counter-demand takes it too, after the demand's plan row, because
//     every row shift holds it.
//   - A write a finished game refuses holds the game's row SHARE, ahead of any asset, and
//     a Shake-Up commit takes it ahead of its effects (ended.go). A Shake-Up
//     roll settles under it too (finalizeShakeUpRoll).
//   - One plan lock per transaction. A move that changes a second plan (a duel's
//     festivity) does so in a second transaction after the first commits, driven by a
//     marker saved in the first (pending_duel_plan_id) and a repair that is safe to run
//     twice. If two plan locks are ever needed, take them in ascending plan id.
//   - Known exception, read and never run: Propose Duel leverages its stakes in the order
//     they were staked, not by id, so it could deadlock against a move that locks by id.
//     Postgres would then fail one of the two requests, which its player can send again.

import (
	"context"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// errPlanNotResolving is what a move finds when the plan it was sent to is no longer resolving.
var errPlanNotResolving = httpErr(http.StatusConflict, "plan is not in resolving status")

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
// The close is part of the move. When the save leaves nothing owed (closeIfDone
// holds the test), the plan is closed in the same transaction: its result, its
// "resolved" line and its scene's end are stored with the step that finished it, so
// a server that stops between the step and the close can no longer leave a plan
// finished and nobody able to close it. The festivity a duel was nested in and the
// row state (which starts the next plan) are announced after the commit.
//
// Lock order: at the top of this file.
func updatePlanLocked(
	ctx context.Context,
	deps *PlanDeps,
	planID int64,
	change func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) error,
) error {
	_, err := updatePlanLockedClosing(ctx, deps, planID, change)
	return err
}

// updatePlanLockedClosing is updatePlanLocked that says which plan its move closed:
// nil when the plan is still open. A route that answers "resolved" (make-choice)
// reads it instead of asking the plan afterwards.
func updatePlanLockedClosing(
	ctx context.Context,
	deps *PlanDeps,
	planID int64,
	change func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) error,
) (*dbgen.Plan, error) {
	return lockAndUpdatePlan(ctx, deps, planID, closeWhenSettled, change)
}

// closeRule says how a locked move closes its plan.
type closeRule struct {
	never bool // a cast: it only makes the roll the rest of the plan waits on
	// pendingToo is for a move that may also be made before the plan starts resolving
	// (a Make Demands winner settling its aim), so it never closes it either.
	pendingToo bool
	// outcome, when set, is for a move that itself ends the plan, with no roll and no choice
	// for closeIfDone to read: an accepted fair trade makes (closeRule{outcome: makeOutcome}),
	// a declined counter-propaganda fizzles (no result is stored). Nothing else is tested.
	outcome string
	// landed, when set, is asked before the plan's status (updatePlanStep, move_step.go):
	// true ends the move there, as a second copy of one already made.
	landed func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) (bool, error)
}

var (
	// closeWhenSettled closes the plan when the move leaves it owing nothing (closeIfDone).
	closeWhenSettled = closeRule{}
	// neverClose is for a move that can never finish a plan: a cast, or a demand's
	// leverage, which changes the roll the plan has yet to resolve.
	neverClose = closeRule{never: true}
	// neverCloseEvenPending is neverClose for a plan that is pending or resolving.
	neverCloseEvenPending = closeRule{pendingToo: true}
)

// lockAndUpdatePlan is the body of both.
func lockAndUpdatePlan(
	ctx context.Context,
	deps *PlanDeps,
	planID int64,
	rule closeRule,
	change func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) error,
) (*dbgen.Plan, error) {
	var closed *dbgen.Plan
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		plan, err := tx.Q.LockPlanForUpdate(ctx, planID)
		if err != nil {
			return fmt.Errorf("lock plan: %w", err)
		}
		resData := loadResolutionData(plan.ResolutionData)
		if rule.landed != nil {
			if landed, err := rule.landed(tx, &plan, &resData); err != nil || landed {
				return err
			}
		}
		if plan.Status != model.PlanResolving && (!rule.pendingToo || plan.Status != model.PlanPending) {
			return errPlanNotResolving
		}
		if err := change(tx, &plan, &resData); err != nil {
			return err
		}
		if err := saveResolutionData(ctx, tx.Q, planID, resData); err != nil {
			return err
		}
		switch {
		case rule.never || rule.pendingToo:
			return nil
		case rule.outcome != "":
			closed, err = storeCloseInTx(ctx, tx, &plan, rule.outcome)
		default:
			closed, err = closeIfDone(ctx, tx, &plan, &resData)
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	if closed != nil {
		afterPlanClosed(ctx, deps, closed)
	}
	return closed, nil
}
