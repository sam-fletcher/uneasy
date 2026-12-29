package handler

// move_step.go — a plan move a player can owe several of (a truth, a reveal, a hidden source,
// a question, an answer, a host's Make, a Chronicle choice), sent twice.
//
// A move runs to its end when the player's connection drops (move_requests.go), so a player who
// sees an error and taps again sends a second copy of a move whose first copy landed, and the
// plan, still owing one, would take it as the next. So the page sends `step`: how many of this
// move it showed as done when these contents were first sent (frontend lib/plans/unansweredMove).
// Under the plan's lock, after who may make the move and before the plan's status or "already
// completed" (updatePlanStep), so that a repeat of the plan's last move is answered too:
//
//   - no step (a tab that loaded before this), or the plan's own count: the move goes ahead.
//   - a lower one, and the plan recorded these contents at that step: the second copy. 200,
//     with nothing written and nothing announced.
//   - anything else: refused (errStepAlreadyTaken), and the page loads the table. A move whose
//     words the plan doesn't keep (a hidden source, a host's Make) has nothing to compare, so
//     a passed step is always refused.
//
// The count a route compares must be one that only this player's own moves raise, or an honest
// move would be refused for someone else's. A question's is the exception: the answer raises it,
// and the asker's form waits for that answer (it offers no question while one is out).
//
// The redelay face has no count: a player holding both seats names the seat (clSubmitRedelay).
// A move that makes a row no count covers (a post, a marginalia) carries an Idempotency-Key
// instead (move_requests.go).

import (
	"context"
	"net/http"

	dbgen "uneasy/db/gen"
)

// errStepAlreadyTaken refuses a move at a step the plan has already filled.
var errStepAlreadyTaken = httpErr(http.StatusConflict, "that choice is already recorded")

// stepLanded reads a move's step against done, the plan's own count. landed is true for the
// second copy of a move the plan recorded: same says whether what it recorded at a step is what
// was sent, and is nil for a move the plan keeps nothing of. It is only asked about a step
// under done; a list the plan keeps may be shorter than its count (a forfeit), so it checks its
// own bounds.
func stepLanded(step *int, done int, same func(at int) bool) (landed bool, err error) {
	if step == nil || *step == done {
		return false, nil
	}
	if at := *step; same != nil && at >= 0 && at < done && same(at) {
		return true, nil
	}
	return false, errStepAlreadyTaken
}

// updatePlanStep is updatePlanLocked for a move that carries a step: landed, which ends in
// stepLanded, is asked first, under the lock. When it answers true nothing is saved or closed,
// and the route answers the move without announcing it (repeat).
func updatePlanStep(
	ctx context.Context,
	deps *PlanDeps,
	planID int64,
	landed func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) (bool, error),
	change func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) error,
) (repeat bool, err error) {
	_, err = lockAndUpdatePlan(ctx, deps, planID, closeRule{
		landed: func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) (bool, error) {
			var lErr error
			repeat, lErr = landed(tx, plan, resData)
			return repeat, lErr
		},
	}, change)
	return repeat, err
}
