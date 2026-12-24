package handler

// handler/demand_log.go — how the action log words a step a Make Demands
// perform-steps winner (the stand-in) takes in the preparer's place.
//
// Ruling (owner, 2026-12-06, "Chat and the action log", "Make Demands in the
// log"): such a step reads "At bob's demand, alice asked carol: …". In the story
// the preparer's character acts and the demander made them, so the one line names
// both: a prefix for the demander, then the preparer as the actor. What the step
// leaves on the board stays the preparer's.
//
// Who gets the prefix is decided by role, never by who sent the request:
//   - A step the stand-in performs in the preparer's place: prefixed.
//   - A third party acting in their own role (the player who answers or vetoes a
//     question, the target choosing a mar, every player's own Chronicle mar pick):
//     no prefix.
//   - The stand-in acting in another seat of their own (the demander can also be
//     Liaise's partner): no prefix.
//   - Any line when the preparer performs their own steps: no prefix.
//
// The wording lives here and nowhere else, so the lines can't drift apart. Callers
// pass the SEAT whose character acts: plan.PreparerID for the preparer's steps, the
// partner for a partner-seat line. Mark glyphs never appear in a Go log body
// (TestNoMarkCharactersInGoStringLiterals), so the prefix is words only.

import (
	"context"
	"fmt"

	dbgen "uneasy/db/gen"
)

// demandPrefix is the "At bob's demand, " clause for a step the demander made.
func demandPrefix(ctx context.Context, q *dbgen.Queries, demanderID int64) string {
	return fmt.Sprintf("At %s's demand, ", playerDisplayName(ctx, q, demanderID))
}

// demandedSeat returns the Make Demands perform-steps winner who made seatID act,
// or 0 when nobody did. Only the preparer's seat is ever demanded of: the winner
// stands in for the preparer one-to-one, so any other seat (a Liaise partner, a
// target) acts in their own role even when the winner happens to hold it. A winner
// who is the preparer changes nothing.
//
// A failed read is an error: a caller that records the break as the stand-in's
// returns it. demandedSeatShown is for a line that only says who.
func demandedSeat(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, seatID int64) (int64, error) {
	if seatID != plan.PreparerID {
		return 0, nil
	}
	winner, err := performStepsWinner(ctx, q, plan)
	if err != nil || winner == plan.PreparerID {
		return 0, err
	}
	return winner, nil
}

// demandedSeatShown is demandedSeat for a log line: a failed read is logged and
// names no stand-in.
func demandedSeatShown(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, seatID int64) int64 {
	winner, err := demandedSeat(ctx, q, plan, seatID)
	if err != nil {
		logFailure(ctx, "read failed", err, "otherwise", "no stand-in named")
	}
	return winner
}

// demandClause is demandPrefix inside a sentence: "at bob's demand, " (lower case).
func demandClause(ctx context.Context, q *dbgen.Queries, demanderID int64) string {
	return fmt.Sprintf("at %s's demand, ", playerDisplayName(ctx, q, demanderID))
}

// demandActor is how a log line names the character that acts at seatID: the
// seat's marked name, behind "At <demander>'s demand, " when a stand-in made the
// preparer's seat act. It is the sentence's first words, so it starts the body.
func demandActor(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, seatID int64) string {
	name := playerDisplayName(ctx, q, seatID)
	if winner := demandedSeatShown(ctx, q, plan, seatID); winner != 0 {
		return demandPrefix(ctx, q, winner) + name
	}
	return name
}

// demandKeepsLine words a take by the asset's own owner, keeperID, made from seatID:
// nothing moved. A stand-in who made the seat act is named first, as on every line of
// theirs. Without one, the demand is mentioned only when the keeper is not the seat
// taking, which makes them a keep-assets winner.
func demandKeepsLine(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, seatID, keeperID int64, asset string,
) string {
	keeper := playerDisplayName(ctx, q, keeperID)
	if standIn := demandedSeatShown(ctx, q, plan, seatID); standIn != 0 {
		return demandPrefix(ctx, q, standIn) + fmt.Sprintf("%s keeps %s.", keeper, asset)
	}
	if keeperID != seatID {
		return fmt.Sprintf("%s keeps %s, under their demand.", keeper, asset)
	}
	return fmt.Sprintf("%s keeps %s.", keeper, asset)
}

// demandWentTo ends a line about a take a stand-in's seat made when a keep-assets
// winner received it: it names them, and their demand unless the line already opens
// with it (they are the stand-in too).
func demandWentTo(ctx context.Context, q *dbgen.Queries, recipientID, standIn int64) string {
	name := playerDisplayName(ctx, q, recipientID)
	if recipientID == standIn {
		return fmt.Sprintf("; it went to %s.", name)
	}
	return fmt.Sprintf("; it went to %s under %s's demand.", name, name)
}

// breakerActor is demandActor for a break, whose breaker pair already says it:
// Player is the character that broke it, ChosenBy the player who chose it. They
// differ only when a stand-in drove the preparer's break.
func breakerActor(ctx context.Context, q *dbgen.Queries, by breaker) string {
	name := playerDisplayName(ctx, q, by.Player)
	if by.ChosenBy != by.Player {
		return demandPrefix(ctx, q, by.ChosenBy) + name
	}
	return name
}
