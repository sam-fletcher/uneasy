package handler

// handler/demands_held.go — a counter-demand that was deferred to "the next plan you
// prepare". It is held by a player and answered by whatever plan they prepare next,
// so preparation reads it. Make Demands' own counter routes place a counter at once
// (plan_make_demands_counter.go), through the same createCounterDemand.

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// The events a counter-demand is announced with.
const (
	demandEventPrepared      = "demand.prepared"
	demandEventCounterPlaced = "demand.counter_placed"
)

// heldCounter is a pending counter-demand that a preparation has just answered.
type heldCounter struct {
	plan         dbgen.Plan // the counter-demand it placed
	originPlanID int64      // the marred demand that owed it
	preparedID   int64      // the plan it landed on
}

// announce tells the table of it, after the preparation's own events and lines. A nil
// counter (nothing was held) says nothing.
func (c *heldCounter) announce(ctx context.Context, deps *PlanDeps) {
	if c == nil {
		return
	}
	announceCounterDemand(ctx, deps, c.plan)
	broadcastEvent(ctx, deps.Manager, c.plan.GameID, demandEventCounterPlaced, map[string]any{
		"plan_id":         c.originPlanID,
		"counter_plan_id": c.plan.ID,
		"triggered_by":    c.preparedID,
	})
}

// pendingCounterDemandFor returns the oldest counter-demand waiting for playerID's next
// plan, or nil. It is read before the preparation's transaction, so a preparation with
// nothing held costs no more inside it. A failed read is logged and answers nil: the
// row stays open for the plan after, and the preparation is not lost to it.
func pendingCounterDemandFor(ctx context.Context, q *dbgen.Queries, playerID int64) *dbgen.PendingCounterDemand {
	pending, err := q.ConsumePendingCounterDemand(ctx, playerID)
	if err != nil {
		if !isNoRows(err) {
			logFailure(ctx, "could not look for a held counter-demand", err, "player_id", playerID)
		}
		return nil
	}
	return &pending
}

// errCounterAnswered is what the savepoint finds when the pending row was answered
// between the preparation's read of it and its write.
var errCounterAnswered = errors.New("the held counter-demand has already been answered")

// answerPendingCounterDemand places, inside the preparation's own transaction (tx, which
// holds the game's lock), the counter-demand held for the plan just prepared: the deferred
// target of a marred demand takes their free counter on it. It returns the prepared plan
// as it now stands (the counter moved it down its row) and the counter, or plan unchanged
// and nil (pending may be nil: nothing is held). Nothing here is announced; the caller does
// that in the same transaction, after the prepared plan's own line.
//
// It never fails the preparation. Its writes are a savepoint of tx, so a failure undoes
// them alone and leaves the row open. That holds only for an error that is returned: a
// failed statement that is swallowed would leave the savepoint unreleasable and take the
// whole preparation with it. So the savepoint holds row writes and reads whose errors
// are all returned, and no log line or name lookup.
func answerPendingCounterDemand(
	ctx context.Context,
	tx *PlanDeps,
	game *dbgen.Game,
	pending *dbgen.PendingCounterDemand,
	plan dbgen.Plan,
) (dbgen.Plan, *heldCounter) {
	// A plan with no row yet (a delay reveal still open), a war and a demand can't be
	// demanded against here: the counter stays for the next plan.
	if pending == nil || plan.RowNumber == nil ||
		plan.PlanType == model.PlanMakeWar || plan.PlanType == model.PlanMakeDemands {
		return plan, nil
	}
	prepared, counter := plan, dbgen.Plan{}
	err := tx.InTx(ctx, func(sp *PlanDeps) error {
		var err error
		// The pending row is keyed on the demander and it is their plan that just
		// landed, so the demander restriction holds by construction.
		if counter, err = createCounterDemand(ctx, sp.Q, game, pending.TargetPlayerID, &plan); err != nil {
			return err
		}
		n, err := sp.Q.ResolvePendingCounterDemand(ctx, dbgen.ResolvePendingCounterDemandParams{
			ID:             pending.ID,
			ResolvedPlanID: &counter.ID,
		})
		if err != nil {
			return fmt.Errorf("mark the counter-demand answered: %w", err)
		}
		if n == 0 {
			return errCounterAnswered
		}
		if prepared, err = sp.Q.GetPlanByID(ctx, plan.ID); err != nil {
			return fmt.Errorf("reload the prepared plan: %w", err)
		}
		return nil
	})
	if err != nil {
		logFailure(ctx, "could not place the held counter-demand; it waits for the next plan", err,
			"plan_id", plan.ID, "pending_id", pending.ID, "game_id", game.ID)
		return plan, nil
	}
	return prepared, &heldCounter{plan: counter, originPlanID: pending.OriginPlanID, preparedID: plan.ID}
}

// createCounterDemand writes a Make Demands plan owned by preparerID against target,
// bypassing token / eligibility / peer checks, and slots it in before target on its row.
// The caller holds the game's row lock and read target under it (or made target itself,
// uncommitted). It only writes rows: the caller announces (announceCounterDemand).
func createCounterDemand(
	ctx context.Context,
	q *dbgen.Queries,
	game *dbgen.Game,
	preparerID int64,
	target *dbgen.Plan,
) (dbgen.Plan, error) {
	var none dbgen.Plan
	switch target.Status {
	case model.PlanResolved, model.PlanCancelled:
		return none, httpErr(http.StatusConflict, "target plan is already resolved or cancelled")
	case model.PlanResolving:
		return none, httpErr(http.StatusConflict,
			"target plan is already resolving — a counter-demand cannot slot in before it")
	case model.PlanPending:
	}
	if target.RowNumber == nil {
		return none, httpErr(http.StatusConflict,
			"target plan has not been assigned a row yet (its delay reveal is still open)")
	}
	row, rowOrder := gamepkg.DemandPlacement(*target.RowNumber, target.RowOrder)
	if row > publicRecordRowCount {
		return none, httpErr(http.StatusConflict, "counter-demand would be placed past row 13")
	}
	if err := q.ShiftRowOrderAtOrAfter(ctx, dbgen.ShiftRowOrderAtOrAfterParams{
		GameID:    game.ID,
		RowNumber: new(row),
		RowOrder:  rowOrder,
	}); err != nil {
		return none, fmt.Errorf("shift row order: %w", err)
	}
	plan, err := q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:         game.ID,
		PlanType:       model.PlanMakeDemands,
		Category:       model.CategoryPower,
		PreparerID:     preparerID,
		RowNumber:      new(row),
		RowOrder:       rowOrder,
		PreparedAtRow:  game.CurrentRow,
		TargetedPlanID: &target.ID,
	})
	if err != nil {
		return none, fmt.Errorf("create counter-demand plan: %w", err)
	}
	return plan, nil
}

// announceCounterDemand tells the table of a counter-demand plan, as a preparation
// would: deps is the transaction's inside one, and the server's after one.
func announceCounterDemand(ctx context.Context, deps *PlanDeps, counter dbgen.Plan) {
	broadcastEvent(ctx, deps.Manager, counter.GameID, model.EventPlanPrepared, model.PlanPayload{Plan: counter})
	broadcastEvent(ctx, deps.Manager, counter.GameID, demandEventPrepared, model.PlanPayload{Plan: counter})
	EmitPlanPrepared(ctx, deps.Q, deps.Manager, counter)
}
