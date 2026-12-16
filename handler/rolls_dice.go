package handler

// handler/rolls_dice.go — Pure dice math + resolution finalization.
//
// This file owns the parts of a dice roll that don't care about HTTP,
// participants, or the stage machine: rolling random faces, the
// interference cancellation algorithm, computing the result and outcome,
// and writing the resolved-roll state to the DB.
//
// finalizeRoll is the one entry point that does mutate DB state; the
// rest are pure functions covered by unit tests in rolls_test.go.

import (
	"context"
	"fmt"
	"math/rand/v2"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// dieEntry is a lightweight representation of a die used in roll processing.
type dieEntry struct {
	id   int64
	face int16
}

// cancelInterference groups dice by face and returns, per cancelled actor
// die, the interference die that cancelled it.
func cancelInterference(actorDice, interfereDice []dieEntry) map[int64]int64 {
	actorByFace := make(map[int16][]dieEntry)
	for _, e := range actorDice {
		actorByFace[e.face] = append(actorByFace[e.face], e)
	}
	intByFace := make(map[int16][]dieEntry)
	for _, e := range interfereDice {
		intByFace[e.face] = append(intByFace[e.face], e)
	}
	pairs := make(map[int64]int64)
	for face, intGroup := range intByFace {
		actorGroup := actorByFace[face]
		n := min(len(intGroup), len(actorGroup))
		for i := range n {
			pairs[actorGroup[i].id] = intGroup[i].id
		}
	}
	return pairs
}

// rollAndCancelDice rolls all dice and applies interference cancellation,
// writing the cancelling die's id back to each cancelled die. Dice that
// already have a face (banked dice no longer do, but Propose Duel's
// pre-set faces survive) keep it; everything else gets a fresh roll.
func rollAndCancelDice(
	ctx context.Context,
	q *dbgen.Queries,
	dice []dbgen.DiceRollDice,
) ([]dieEntry, map[int64]struct{}, error) {
	var actorDice, interfereDice []dieEntry
	for _, d := range dice {
		var f int16
		if d.Face != nil && *d.Face >= 1 && *d.Face <= diceSides {
			f = *d.Face
		} else {
			f = int16(rand.IntN(diceSides) + 1)
			if err := q.SetDieFace(ctx, dbgen.SetDieFaceParams{ID: d.ID, Face: &f}); err != nil {
				return nil, nil, fmt.Errorf("could not set die face: %w", err)
			}
		}
		e := dieEntry{id: d.ID, face: f}
		if d.IsInterference {
			interfereDice = append(interfereDice, e)
		} else {
			actorDice = append(actorDice, e)
		}
	}
	pairs := cancelInterference(actorDice, interfereDice)
	cancelledIDs := make(map[int64]struct{}, len(pairs))
	for cancelledID, byID := range pairs {
		byVal := byID
		if err := q.SetDieCancelledBy(ctx, dbgen.SetDieCancelledByParams{
			ID: cancelledID, CancelledByDieID: &byVal,
		}); err != nil {
			return nil, nil, fmt.Errorf("could not cancel die: %w", err)
		}
		cancelledIDs[cancelledID] = struct{}{}
	}
	return actorDice, cancelledIDs, nil
}

// calculateRollResult computes the result and outcome of a resolved roll.
// result = number of distinct faces in the actor's uncancelled dice;
// outcome = "make" when result ≥ effective difficulty, else "mar".
func calculateRollResult(
	actorDice []dieEntry,
	cancelledIDs map[int64]struct{},
	roll *dbgen.DiceRoll,
) (int16, string) {
	distinctFaces := make(map[int16]struct{})
	for _, e := range actorDice {
		if _, exists := cancelledIDs[e.id]; !exists {
			distinctFaces[e.face] = struct{}{}
		}
	}
	result := int16(len(distinctFaces))

	effectiveDifficulty := roll.Difficulty
	if roll.AdjustedDifficulty != nil {
		effectiveDifficulty = *roll.AdjustedDifficulty
	}
	outcome := marOutcome
	if result >= effectiveDifficulty {
		outcome = makeOutcome
	}
	return result, outcome
}

// finalizeRoll rolls every die, applies interference cancellation, writes
// the result/outcome to the DB, and broadcasts roll.resolved. Called from
// maybeAutoResolve.
//
// A plan's roll resolves in ONE transaction under the plan's row lock (settleRoll):
// the dice, the outcome, the roll's line, the outcome a plan records by itself when
// the dice land (applyAutoChoiceOnRoll) and the close that follows it. A server
// that stops, or a step that fails, anywhere in it leaves the roll as it was, still
// open, and settles nothing. What re-runs it is a ready: this route's repeat of a
// ready (from any participant: the server accepts it and finds everyone ready) or
// the next player's. When the failed request was the last ready, every participant is
// ready, the row waits on nobody, and nothing else would run it, so the page offers
// "Try the roll again" (lib/rollRetry.ts), which sends that ready again.
//
// On `main` the same failure left the roll differently, and a failure after the
// result was stored stranded it differently: the roll was RESOLVED with its outcome
// applied to nothing (or applied, the plan never closed), the failed ready answered
// 500 or 200, and the preparer's make-choice or the retry of a refused choice
// (autoCompleteIfDone) repaired it. That repair was a button a player could press; the
// open roll this leaves is not, which is why the retry button exists. A failure before
// the result was stored (the dice, the roll's own save) stuck `main` the same way, and
// so did the skipped-leverage path. The lock is taken before any write, so two
// requests that land the last "ready" at once settle it once: the second finds the
// roll resolved and says nothing.
//
// Shake-up rolls (roll.IsShakeUp) have no difficulty and no make/mar
// outcome — the result (distinct faces) is a token grant, not a check — so
// they resolve with outcome=NULL and skip the plan-oriented follow-up
// (applyAutoChoiceOnRoll, the roll.resolved chat post, RowState) in favor of
// finalizeShakeUpRoll (handler/shake_up_rolls.go), which grants tokens and advances
// the roller/step. Neither they nor a roll with no plan take a plan's lock.
func finalizeRoll(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
) error {
	deps := &PlanDeps{Store: &db.Store{Q: q}, Manager: manager}

	if roll.IsShakeUp || roll.PlanID == nil {
		settled, err := settleRoll(ctx, deps, roll)
		if err != nil {
			return err
		}
		if roll.IsShakeUp {
			return finalizeShakeUpRoll(ctx, q, manager, &settled.resolved, settled.actorDice, settled.result)
		}
		broadcastRowState(ctx, q, manager, roll.GameID)
		return nil
	}

	var settled *settledRoll
	err := deps.InTx(ctx, func(tx *PlanDeps) error {
		// The plan first, before any write: this is the order every plan route takes.
		if _, err := tx.Q.LockPlanForUpdate(ctx, *roll.PlanID); err != nil {
			return fmt.Errorf("lock plan: %w", err)
		}
		fresh, err := tx.Q.GetDiceRollByID(ctx, roll.ID)
		if err != nil {
			return err
		}
		if fresh.ResolvedAt.Valid {
			return nil // another request settled it while this one waited for the lock
		}
		settled, err = settleRoll(ctx, tx, &fresh)
		return err
	})
	if err != nil {
		return err
	}
	if settled == nil {
		return nil
	}
	// The roll is settled for good; what is left is announcement, owed whether or
	// not the request that made it is still there.
	ctx = context.WithoutCancel(ctx)
	if settled.closed != nil {
		handOffFromDuel(ctx, q, manager, *settled.closed)
	}
	// Roll outcome can change the RowState — e.g. a marred Make Demands
	// roll transitions plan_resolving → await_demand_counter. Recompute
	// and broadcast unconditionally; ComputeRowState is cheap and the
	// no-op case is harmless on the client.
	broadcastRowState(ctx, q, manager, roll.GameID)
	return nil
}

// settledRoll is what settleRoll leaves for what follows it.
type settledRoll struct {
	resolved  dbgen.DiceRoll
	result    int16
	actorDice int16
	closed    *dbgen.Plan // the plan the roll's outcome closed, nil if it is still open
}

// settleRoll is the roll's own work: roll the dice, store the result, post the roll's
// line, record the outcome for a plan that records it itself, and send roll.resolved.
// Everything goes through deps, so a caller that wants it atomic hands it a
// transaction's (finalizeRoll, the duel's last bout) and the events wait for the
// commit. It sends no row state and starts nothing: that is the caller's, after the
// commit.
func settleRoll(ctx context.Context, deps *PlanDeps, roll *dbgen.DiceRoll) (*settledRoll, error) {
	q := deps.Q
	dice, err := q.ListDiceByRoll(ctx, roll.ID)
	if err != nil {
		return nil, err
	}
	actorDice, cancelledIDs, err := rollAndCancelDice(ctx, q, dice)
	if err != nil {
		return nil, err
	}
	result, outcome := calculateRollResult(actorDice, cancelledIDs, roll)

	var outcomeParam *string
	if !roll.IsShakeUp {
		outcomeParam = &outcome
	}
	if err := q.ResolveDiceRoll(ctx, dbgen.ResolveDiceRollParams{
		ID: roll.ID, Result: &result, Outcome: outcomeParam,
	}); err != nil {
		return nil, err
	}
	resolved, err := q.GetDiceRollByID(ctx, roll.ID)
	if err != nil {
		return nil, err
	}
	settled := &settledRoll{resolved: resolved, result: result, actorDice: int16(len(actorDice))}
	if !roll.IsShakeUp {
		// The roll's own line goes first, so everything an auto-applied outcome then
		// logs reads as what the roll caused ("rolled 2 vs 3 → Mar", then the trade),
		// not the other way round.
		effectiveDifficulty := resolved.Difficulty
		if resolved.AdjustedDifficulty != nil {
			effectiveDifficulty = *resolved.AdjustedDifficulty
		}
		EmitRollResolved(ctx, q, deps.Manager, &resolved, result, outcome, effectiveDifficulty)
		// Plans whose post-roll make-choice carries no decision (Propose Decree, and
		// any plan whose margin leaves one legal pick) record the outcome here,
		// before the broadcasts below, so every client that refetches on
		// roll.resolved already sees the result applied — no flash of a decision-free
		// gate, and the async sub-flow advances immediately.
		if settled.closed, err = applyAutoChoiceOnRoll(ctx, deps, &resolved); err != nil {
			return nil, err
		}
	}
	finalDice, err := q.ListDiceByRoll(ctx, roll.ID)
	if err != nil {
		finalDice = []dbgen.DiceRollDice{}
	}
	cancelledDice := []dbgen.DiceRollDice{}
	for _, d := range finalDice {
		if d.IsCancelled {
			cancelledDice = append(cancelledDice, d)
		}
	}
	broadcastEvent(ctx, deps.Manager, roll.GameID, model.EventRollResolved, model.RollResolvedPayload{
		Roll:          resolved,
		Dice:          finalDice,
		CancelledDice: cancelledDice,
	})
	return settled, nil
}
