package handler

// handler/rolls_stage.go — Stage machine internals for dice rolls.
//
// This file owns the participant/intent/ready state and the sweeps that
// keep it consistent. HTTP handlers in rolls.go call into these helpers;
// rolls_dice.go handles the math once the stage machine decides it's time
// to resolve.
//
// Stage transitions: decide_vote → voting → leverage → resolved. Clients never
// write the stage column; the server moves it in CallVote (to voting), in
// advanceToLeverage and the last difficulty vote's transaction
// (saveDifficultyVote, to leverage), and by ResolveDiceRoll (in settleRoll).

import (
	"context"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"
)

// seedRollParticipants inserts a dice_roll_participants row for every player
// in the game. Actor is created with intent='aid' (implicit); others with
// intent=NULL. Every participant who has no dice to commit (no unleveraged
// assets, no unspent banked dice) is auto-readied at seed — there is
// nothing for them to do, so blocking on their explicit Ready click would
// just be busywork.
//
// Exception: a Make Demands pre-roll option winner against the roll's plan —
// control_leverage or keep_or_change_target — is always seeded UNREADY, even
// with no own dice, until they finalize their decision (see
// pendingDemandRollBlockers). Otherwise a winner with nothing of their own to
// commit would be auto-readied here and the roll could resolve before they ever
// set the preparer's leverage or re-aimed the plan. planID is the roll's plan
// (nil for plan-less rolls), used only to find those winners.
func seedRollParticipants(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, rollID, actorID int64,
	planID *int64,
) error {
	seeds, err := rollParticipantSeeds(ctx, q, gameID, actorID, planID)
	if err != nil {
		return err
	}
	return insertRollParticipants(ctx, q, rollID, seeds)
}

// rollParticipantSeed is one player's row on a new roll.
type rollParticipantSeed struct {
	playerID int64
	intent   *string
	ready    bool
}

// rollParticipantSeeds reads everything the roll's participants are built from and
// writes nothing. createPlanRoll calls it before its first insert: a read that
// failed after the roll was made would leave a roll with no participants, which
// nothing ever resolves, and the retry would be told the dice are already cast.
func rollParticipantSeeds(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, actorID int64,
	planID *int64,
) ([]rollParticipantSeed, error) {
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return nil, fmt.Errorf("load players: %w", err)
	}
	demandBlockers := map[int64]bool{}
	if planID != nil {
		plan, err := q.GetPlanByID(ctx, *planID)
		if err != nil {
			return nil, fmt.Errorf("load the roll's plan: %w", err)
		}
		if demandBlockers, err = pendingDemandRollBlockersForNewRoll(ctx, q, &plan); err != nil {
			return nil, fmt.Errorf("check who holds the roll: %w", err)
		}
	}
	aid := intentAid
	seeds := make([]rollParticipantSeed, 0, len(players))
	for _, p := range players {
		var intent *string
		if p.ID == actorID {
			intent = &aid
		}
		canCommit, err := playerCanCommit(ctx, q, gameID, p.ID)
		if err != nil {
			return nil, err
		}
		// A Make Demands winner who has not finalized blocks the roll until they do.
		seeds = append(seeds, rollParticipantSeed{
			playerID: p.ID, intent: intent, ready: !canCommit && !demandBlockers[p.ID],
		})
	}
	return seeds, nil
}

func insertRollParticipants(ctx context.Context, q *dbgen.Queries, rollID int64, seeds []rollParticipantSeed) error {
	for _, s := range seeds {
		if err := q.CreateRollParticipant(ctx, dbgen.CreateRollParticipantParams{
			RollID:   rollID,
			PlayerID: s.playerID,
			Intent:   s.intent,
			IsReady:  s.ready,
		}); err != nil {
			return fmt.Errorf("create participant: %w", err)
		}
	}
	return nil
}

// rollDemandBlockersPending returns the Make Demands pre-roll option winners
// (control_leverage, keep_or_change_target) who still owe a decision on this
// roll's plan. Used by the auto-ready sweep and the skip-leverage short-circuit
// to keep those winners blocking the roll until they finalize.
//
// A failed read is an error, never "nobody holds it": the sweeps would ready a winner
// who owes a decision, and the roll would resolve without it.
func rollDemandBlockersPending(
	ctx context.Context, q *dbgen.Queries, roll *dbgen.DiceRoll,
) (map[int64]bool, error) {
	if roll.PlanID == nil {
		return nil, nil
	}
	plan, err := q.GetPlanByID(ctx, *roll.PlanID)
	if err != nil {
		return nil, err
	}
	return pendingDemandRollBlockers(ctx, q, &plan)
}

// playerCanCommit returns true when the player has at least one
// unleveraged, non-destroyed asset OR one unspent banked die.
func playerCanCommit(ctx context.Context, q *dbgen.Queries, gameID, playerID int64) (bool, error) {
	assets, err := q.ListAssetsByOwner(ctx, playerID)
	if err != nil {
		return false, fmt.Errorf("list assets: %w", err)
	}
	for _, a := range assets {
		if !a.IsDestroyed && !a.IsLeveraged {
			return true, nil
		}
	}
	count, err := q.CountUnspentBankedDiceByPlayer(ctx, dbgen.CountUnspentBankedDiceByPlayerParams{
		GameID:   gameID,
		PlayerID: playerID,
	})
	if err != nil {
		return false, fmt.Errorf("count banked dice: %w", err)
	}
	return count > 0, nil
}

// runAutoReadySweep flips the given player to is_ready=true if they have no
// dice left to commit. Broadcasts roll.ready_changed with forced=true when
// it triggers. No-op if the player is already ready or still has dice.
func runAutoReadySweep(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	playerID int64,
) error {
	part, err := q.GetParticipant(ctx, dbgen.GetParticipantParams{
		RollID: roll.ID, PlayerID: playerID,
	})
	if err != nil {
		return err
	}
	if part.IsReady {
		return nil
	}
	can, err := playerCanCommit(ctx, q, roll.GameID, playerID)
	if err != nil {
		return err
	}
	if can {
		return nil
	}
	// A Make Demands pre-roll option winner who hasn't finalized stays unready
	// even with no own dice — their pending decision blocks the roll.
	// The sweep runs after the die or the decision that prompted it has been saved, so
	// a failed read here must not fail that request. Leave the player unready: they
	// can still press Ready, which is the safe side.
	blockers, err := rollDemandBlockersPending(ctx, q, roll)
	if err != nil {
		logFailure(ctx, "could not check who holds the roll; leaving the player unready", err,
			"roll_id", roll.ID, "player_id", playerID)
		return nil
	}
	if blockers[playerID] {
		return nil
	}
	if err := q.SetParticipantReady(ctx, dbgen.SetParticipantReadyParams{
		RollID: roll.ID, PlayerID: playerID, IsReady: true,
	}); err != nil {
		return err
	}
	broadcastEvent(ctx, manager, roll.GameID, model.EventRollReadyChanged, model.RollReadyChangedPayload{
		RollID:   roll.ID,
		PlayerID: playerID,
		IsReady:  true,
		Forced:   true,
		Reason:   "no_dice_remaining",
	})
	return nil
}

// runAutoUnreadySweep flips every opposing-side participant who is currently
// ready AND still has dice to commit back to is_ready=false. "Opposing" is
// determined by the just-committed die's interference flag.
func runAutoUnreadySweep(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	committedIsInterference bool,
) error {
	participants, err := q.ListParticipantsByRoll(ctx, roll.ID)
	if err != nil {
		return err
	}
	// Aid commit (is_interference=false) un-readies interferers.
	// Interfere commit (is_interference=true) un-readies aiders (incl. actor).
	opposingIntent := intentInterfere
	if committedIsInterference {
		opposingIntent = intentAid
	}
	for _, p := range participants {
		if !p.IsReady {
			continue
		}
		// Locked-ready (no dice) participants stay ready — can't commit anyway.
		can, err := playerCanCommit(ctx, q, roll.GameID, p.PlayerID)
		if err != nil {
			return err
		}
		if !can {
			continue
		}
		// Actor counts as aid; non-actors must have explicit matching intent.
		isOpposing := false
		if opposingIntent == intentAid {
			if p.PlayerID == roll.ActorID {
				isOpposing = true
			} else if p.Intent != nil && *p.Intent == intentAid {
				isOpposing = true
			}
		} else if p.Intent != nil && *p.Intent == intentInterfere {
			isOpposing = true
		}
		if !isOpposing {
			continue
		}
		if err := q.SetParticipantReady(ctx, dbgen.SetParticipantReadyParams{
			RollID: roll.ID, PlayerID: p.PlayerID, IsReady: false,
		}); err != nil {
			return err
		}
		broadcastEvent(ctx, manager, roll.GameID, model.EventRollReadyChanged, model.RollReadyChangedPayload{
			RollID:   roll.ID,
			PlayerID: p.PlayerID,
			IsReady:  false,
			Forced:   true,
			Reason:   "opposing_leverage",
		})
	}
	return nil
}

// maybeAutoResolve rolls and resolves the roll if every participant is ready.
// A roll with zero participant rows is treated as malformed (it predates the
// stage-machine migration, or seeding failed) and is left alone — otherwise
// the unready count would be 0 vacuously and the next Ready click would
// auto-resolve a roll nobody has actually committed to.
func maybeAutoResolve(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
) error {
	participants, err := q.ListParticipantsByRoll(ctx, roll.ID)
	if err != nil {
		return err
	}
	if len(participants) == 0 {
		return nil
	}
	for _, p := range participants {
		if !p.IsReady {
			return nil
		}
	}
	return finalizeRoll(ctx, q, manager, roll)
}

// leveragePlan is what entering the leverage stage will do, read before anything is
// written: whether nobody has anything to commit (and no demand winner owes a decision),
// so the roll skips the stage and resolves.
type leveragePlan struct{ skip bool }

// planLeverageAdvance reads what advanceToLeverage needs. Callers that have already
// written something this request (the last vote, a new roll) call it BEFORE their first
// write, or inside the transaction that holds it: a read that failed after the write
// would answer 500 with the write in, and the retry would meet the state it left.
func planLeverageAdvance(ctx context.Context, q *dbgen.Queries, roll *dbgen.DiceRoll) (leveragePlan, error) {
	participants, err := q.ListParticipantsByRoll(ctx, roll.ID)
	if err != nil {
		return leveragePlan{}, err
	}
	anyCanCommit := false
	for _, p := range participants {
		can, err := playerCanCommit(ctx, q, roll.GameID, p.PlayerID)
		if err != nil {
			return leveragePlan{}, err
		}
		if can {
			anyCanCommit = true
			break
		}
	}
	// A pending demand option winner still has a decision to make even when
	// nobody can commit dice, so the roll must not short-circuit past them.
	demandBlockers, err := rollDemandBlockersPending(ctx, q, roll)
	if err != nil {
		return leveragePlan{}, err
	}
	return leveragePlan{skip: !anyCanCommit && len(demandBlockers) == 0}, nil
}

// advanceToLeverage sets stage='leverage', then does what follows it (enterLeverage).
func advanceToLeverage(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	lp leveragePlan,
) error {
	if err := q.SetDiceRollStage(ctx, dbgen.SetDiceRollStageParams{
		ID: roll.ID, Stage: stageLeverage,
	}); err != nil {
		return err
	}
	roll.Stage = stageLeverage
	return enterLeverage(ctx, q, manager, roll, lp)
}

// enterLeverage is what follows the save of stage='leverage': it broadcasts the stage
// change, runs the skip-leverage short-circuit lp says to (force everyone ready, emit a
// Trace chat log, resolve), then runs maybeAutoResolve. lp comes from
// planLeverageAdvance. roll must carry what was saved, the adjusted difficulty too: a
// roll with no plan is settled from it. A caller that saved the stage inside its own
// transaction (the last difficulty vote) calls this after the commit, not
// advanceToLeverage: writing the stage again could undo a resolve made in between.
func enterLeverage(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	lp leveragePlan,
) error {
	broadcastEvent(ctx, manager, roll.GameID, model.EventRollStageChanged, model.RollStageChangedPayload{
		RollID: roll.ID, Stage: stageLeverage,
	})
	// The acting set changes to "unready participants" (covers both SkipVote
	// and Vote's final-vote path, which both funnel through here). Redundant
	// with finalizeRoll's broadcast if the skip-leverage short-circuit below
	// immediately resolves the roll — harmless.
	broadcastRowState(ctx, q, manager, roll.GameID)

	if lp.skip {
		if err := q.SetAllParticipantsReady(ctx, roll.ID); err != nil {
			return err
		}
		EmitRollSkipLeverage(ctx, q, manager, roll)
	}

	return maybeAutoResolve(ctx, q, manager, roll)
}

// postCommitSweeps runs the auto-unready / auto-ready sweeps and triggers
// auto-resolution if appropriate. Called by commitDie after any successful
// commit (asset leverage or banked-die spend).
func postCommitSweeps(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	committerID int64,
	committedIsInterference bool,
) error {
	if err := runAutoUnreadySweep(ctx, q, manager, roll, committedIsInterference); err != nil {
		return err
	}
	if err := runAutoReadySweep(ctx, q, manager, roll, committerID); err != nil {
		return err
	}
	// The sweeps above can flip readiness on several participants at once;
	// recompute the unready acting set. Redundant with finalizeRoll's own
	// broadcast if maybeAutoResolve below fully resolves the roll — harmless.
	broadcastRowState(ctx, q, manager, roll.GameID)
	return maybeAutoResolve(ctx, q, manager, roll)
}

// commitDie is the shared tail of LeverageRoll and UseBankedDie. The source
// has already been validated and its mark-as-used side effects applied; this
// helper creates the die row, broadcasts roll.leverage_added, writes the
// chat log, and runs the post-commit sweeps (including auto-resolve).
//
// leveraged is the asset the die came from, nil for banked-die spends (the chat
// log substitutes "banked die" in that case).
func commitDie(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
	manager *hub.Manager,
	roll *dbgen.DiceRoll,
	player *dbgen.Player,
	isInterference bool,
	leveraged *dbgen.Asset,
) (dbgen.DiceRollDice, bool) {
	var leveragedAssetID *int64
	if leveraged != nil {
		leveragedAssetID = &leveraged.ID
	}
	die, err := q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
		RollID:           roll.ID,
		PlayerID:         player.ID,
		IsInterference:   isInterference,
		LeveragedAssetID: leveragedAssetID,
	})
	if err != nil {
		respondInternalErr(w, r, "could not add die to roll", err)
		return dbgen.DiceRollDice{}, false
	}
	var assetIDForEvent int64
	if leveragedAssetID != nil {
		assetIDForEvent = *leveragedAssetID
	}
	broadcastEvent(ctx, manager, roll.GameID, model.EventRollLeverageAdded, model.RollLeverageAddedPayload{
		RollID:         roll.ID,
		PlayerID:       player.ID,
		AssetID:        assetIDForEvent,
		IsInterference: isInterference,
		Die:            die,
	})
	EmitRollCommit(ctx, q, manager, roll, player, isInterference, leveraged)
	if err := postCommitSweeps(ctx, q, manager, roll, player.ID, isInterference); err != nil {
		respondInternalErr(w, r, "could not run sweeps", err)
		return dbgen.DiceRollDice{}, false
	}
	return die, true
}
