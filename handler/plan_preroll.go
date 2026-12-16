package handler

// handler/plan_preroll.go — the pre-roll narration step shared by Spread
// Propaganda and Spread Rumors (adr/audit/FINDINGS.md Tier 3 #10).
//
// The rulebook gives both plans a pre-roll ("Summarize the message you want the
// public to take from your propaganda…", "State the rumor you plan to spread and
// explain how you're spreading it"). It is a gate for a reason, not for staging:
// the other players read it to decide whether to help or interfere, so it has to
// be on the table BEFORE the roll opens (design principle 1), and it
// is the commitment moment for what the prepare-time note only sketched
// (principle 2).
//
// Shape, as in Seek Answers: OnResolve parks the plan in 'resolving' with no roll
// and no PreRoll flag; the preparer's cast-roll route records and posts the
// narration, creates the roll and flips the flag. The preparer casts even when a
// Make Demands perform_steps winner holds the post-roll steps — the narration is
// the preparer's own account of what they prepared, like Seek Answers'.

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// requirePreRollOpen is the shared preamble of the cast-roll routes: a resolving
// plan of the wanted type, the preparer (strictly — never a demand winner), and
// no roll yet. Writes the HTTP error and returns ok=false otherwise.
func requirePreRollOpen(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	wantType model.PlanType,
) (*dbgen.Plan, *dbgen.Player, bool) {
	plan, player, ok := requirePlanForExtraRoute(w, r, q, wantType)
	if !ok {
		return nil, nil, false
	}
	if player.ID != plan.PreparerID {
		respondErr(w, http.StatusForbidden, "only the preparer can use this route")
		return nil, nil, false
	}
	// The roll's existence is the authority — it also covers plans that rolled
	// before the step existed, which carry no flag.
	if rolled, err := planHasRoll(r.Context(), q, plan.ID); err != nil || rolled {
		respondLookup(r.Context(), w, err, http.StatusConflict, "the dice have already been cast")
		return nil, nil, false
	}
	return plan, player, true
}

// planHasRoll reports whether planID's dice have been cast. A failed read is an
// error, never "no": a second roll is what it would let through.
func planHasRoll(ctx context.Context, q *dbgen.Queries, planID int64) (bool, error) {
	_, err := q.GetDiceRollByPlanID(ctx, &planID)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

// castPlanRoll runs a plan's cast in ONE transaction under the plan's row lock: whatever
// cast writes (the plan's own state, the narration, the roll with its dice and
// participants) lands together or not at all, and the events and posts it makes are held
// until the commit (tx.go). So a failed read or insert leaves nothing behind (no roll
// without participants, no closed step without a roll, no narration on the table twice
// after a retry), and a second cast on the locked row is refused. cast runs on the locked
// plan and its state; it returns the roll it made and saves nothing itself (lockAndUpdatePlan
// saves resData).
func castPlanRoll(
	ctx context.Context,
	deps *PlanDeps,
	planID int64,
	cast func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) (*dbgen.DiceRoll, error),
) (*dbgen.DiceRoll, error) {
	var roll *dbgen.DiceRoll
	// A cast never closes the plan: it only makes the roll the rest of the plan waits on.
	_, err := lockAndUpdatePlan(
		ctx,
		deps,
		planID,
		neverClose,
		func(tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData) error {
			// The roll's existence is the authority, as in requirePreRollOpen.
			if rolled, err := planHasRoll(ctx, tx.Q, plan.ID); err != nil {
				return err
			} else if rolled {
				return httpErr(http.StatusConflict, "the dice have already been cast")
			}
			var err error
			roll, err = cast(tx, plan, resData)
			return err
		},
	)
	if err != nil {
		return nil, err
	}
	return roll, nil
}

// openPreRollRoll creates the plan's roll once its pre-roll narration is in.
func openPreRollRoll(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	difficulty int16,
) (*dbgen.DiceRoll, error) {
	game, err := deps.Q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return nil, err
	}
	return createPlanRoll(ctx, deps.Q, deps.Manager, &game, plan, difficulty, plan.PreparerID)
}

// postPlanNarration publishes a player's narration for a plan step as their own
// scene post, anchored to the plan's row. It is the "posted (and logged)" half of
// a narration step: the words stay the player's, in the unified chat feed, where
// the table reads them.
//
// Errors are swallowed, so the step goes ahead without its words on the record. Whether
// anything else keeps the text depends on the plan: Spread Propaganda and Spread Rumors
// store it in resolution_data, Seek Answers what was learned as a truth (migration 083), Make Demands
// keeps only a done flag. For that one a failed post is a lost narration, which is a gap
// for a caller outside a transaction. Inside one (demand-narrate, seek-cast-roll) a
// failed insert aborts the transaction, so the next statement fails and the whole step
// rolls back: the words and the roll go together or not at all.
func postPlanNarration(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, authorID int64, body string) {
	post, err := deps.Q.CreatePlayerMessage(ctx, dbgen.CreatePlayerMessageParams{
		GameID:    plan.GameID,
		AuthorID:  &authorID,
		Body:      body,
		RowNumber: plan.RowNumber,
		PlanID:    &plan.ID,
	})
	if err != nil {
		return
	}
	if h, ok := deps.Manager.Get(plan.GameID); ok {
		h.BroadcastEvent(model.EventScenePostCreated, model.ScenePostCreatedPayload{Post: post})
	}
}

// ChoiceGate is an optional PlanHandler capability: a server-side precondition on
// make-choice for steps that must come first. MakeChoice consults it before
// anything is applied and answers with the returned error's status (a *httpError)
// or 409. By the time a gate runs the plan has a roll and its outcome is settled:
// MakeChoice itself refuses every plan's choice with no roll (errNoRollYet) or
// while the roll is still open (errDiceNotSettled), so a gate never has to repeat
// either. (The nil-roll branches in the existing gates are therefore unreachable
// through make-choice; they stay as a second line of defence.)
//
// A gate is for the steps that must come first even once the dice have settled —
// a counter-rumor to write, an invoke phase to close, a mar that is another
// player's to choose.
type ChoiceGate interface {
	CheckChoice(
		ctx context.Context,
		q *dbgen.Queries,
		plan *dbgen.Plan,
		player *dbgen.Player,
		resData *ResolutionData,
		roll *dbgen.DiceRoll,
		result string,
	) error
}

// errDiceNotSettled is the refusal for a make/mar submitted while the roll is
// still open. MakeChoice applies it to every plan that has a roll.
var errDiceNotSettled = errors.New("the dice haven't settled yet — wait for the roll before choosing options")

// errNoRollYet is the refusal for a make/mar submitted before the plan has any
// roll to back it.
var errNoRollYet = errors.New("the dice haven't been rolled yet — there is no outcome to choose options for")
