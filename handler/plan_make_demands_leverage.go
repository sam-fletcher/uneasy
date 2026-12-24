package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── demand-leverage (Stage 4) ────────────────────────────────────────────────
//
// Mounted on the *target* plan: POST /api/plans/:planId/demand-leverage with
// body {"asset_ids": [int64]}. Callable only by the control_leverage winner of
// a resolved, made demand against this plan, while the target plan is still
// in its leverage window (status = resolving, roll open). Leverages the chosen
// subset of the target preparer's own assets onto the target plan's roll.
// The target preparer's own leverage of their own assets is separately blocked
// while a control_leverage winner exists (see handler/rolls.go LeverageRoll).
//
// This call is the winner's FINALIZE signal: it flips the plan's
// demand_leverage_finalized flag, after which the winner stops blocking the roll
// and readies normally (so the roll can auto-resolve). An empty asset_ids list is
// valid and meaningful — it leverages none of the preparer's assets, deliberately
// guaranteeing the roll's failure per the rulebook. Until this fires, the winner is
// seeded unready and excluded from the auto-ready sweeps (see rolls_stage.go), so
// the roll cannot resolve without them.
//
// The decision is made once (RULINGS, Make Demands; book p.67): the same set sent
// again answers 200 and writes nothing, and any other set is refused.
//
// The checks that can change, the dice, the assets, the log line and the flag are
// one commit under the target plan's lock, with the assets locked after it.
func mdDemandLeverageHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType == model.PlanMakeDemands {
			respondErr(w, http.StatusBadRequest, "demand-leverage is mounted on the target plan, not the demand plan")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "target plan is not in resolving status")
			return
		}

		ctx := r.Context()
		// A resolved demand's winners never change, so they are read before the lock.
		_, winners, err := DemandWinnersForTargetPlan(ctx, deps.Q, plan)
		if err != nil {
			respondInternalErr(w, r, "could not load demand winners", err)
			return
		}
		winnerID, ok := winners[gamepkg.DemandOptionControlLeverage]
		if !ok || winnerID == 0 {
			respondErr(w, http.StatusConflict, "no control_leverage winner on this plan")
			return
		}
		if player.ID != winnerID {
			respondErr(w, http.StatusForbidden, "only the control_leverage winner may set leverage here")
			return
		}
		// The option drew a dud: this target has no roll of the preparer's own to
		// leverage into (audit D7). Say so rather than reaching for whatever roll
		// happens to carry this plan_id — for a Host Festivity that is a *guest's*
		// roll, and spending the host's assets into it would be interference by a
		// player who never chose to interfere.
		if !mdTargetHasPreparerRoll(plan.PlanType) {
			respondErr(w, http.StatusConflict, fmt.Sprintf(
				"leverage control is inert against %s: the plan has no roll of its preparer's own to leverage into",
				planLabel(plan.PlanType)))
			return
		}

		var body struct {
			AssetIDs []int64 `json:"asset_ids"`
		}
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		players, err := deps.Q.GetPlayersByGame(ctx, plan.GameID)
		if err != nil {
			respondReadFailed(ctx, w, "could not load the players", err)
			return
		}
		ctx = withKnownPlayers(ctx, players...)

		var roll dbgen.DiceRoll
		_, err = lockAndUpdatePlan(ctx, deps, plan.ID, neverClose,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var lockedErr error
				roll, lockedErr = mdSettleLeverage(ctx, tx, locked, resData, player.ID, body.AssetIDs)
				return lockedErr
			})
		if err != nil && !errors.Is(err, errMdAlreadySettled) {
			respondHTTPErr(w, r, err)
			return
		}
		// Whoever had readied against these dice is asked again, as on the roll's own
		// leverage route (commitDie): after the commit, and before mdReleaseRoll, whose
		// ready check can resolve the roll. Only the request that stored the decision
		// asks: an exact repeat adds no dice and writes nothing (RULINGS, Make Demands),
		// so it takes back no Ready pressed since. A server stopped between the commit
		// and here leaves them ready, which is accepted as rare.
		held := &roll
		if err == nil && len(body.AssetIDs) > 0 && rollIsOpen(&roll) {
			if sweepErr := runAutoUnreadySweep(context.WithoutCancel(ctx), deps.Q, deps.Manager, &roll,
				plan.PreparerID != roll.ActorID); sweepErr != nil {
				logFailure(ctx, "could not ask the other side about the new dice", sweepErr, "roll_id", roll.ID)
				held = nil // releasing it now could resolve the roll over them
			}
		}
		// An exact repeat does this too: it finishes what a stop after the first
		// commit left undone.
		mdReleaseRoll(ctx, deps, plan.GameID, held, player.ID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"roll_id":   roll.ID,
			"asset_ids": body.AssetIDs,
		})
	}
}

// errMdAlreadySettled is how a locked move says the request only repeats the decision
// already stored: nothing is written, and the answer is 200.
var errMdAlreadySettled = errors.New("this decision is already stored")

// mdLeverageSettledMsg is the 409 for a second, different leverage decision.
const mdLeverageSettledMsg = "the leverage decision on this roll is already settled"

// mdSettleLeverage is the control_leverage winner's decision, on the locked plan: it
// puts the named assets of the preparer's on the plan's roll, posts the line and marks
// the decision made. It returns the roll, and errMdAlreadySettled for a repeat.
func mdSettleLeverage(
	ctx context.Context,
	tx *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	winnerID int64,
	assetIDs []int64,
) (dbgen.DiceRoll, error) {
	roll, err := tx.Q.GetDiceRollByPlanID(ctx, &plan.ID)
	if err != nil {
		return roll, lookupErr(ctx, err, http.StatusConflict, "target plan has no open roll")
	}
	dice, err := tx.Q.ListDiceByRoll(ctx, roll.ID)
	if err != nil {
		return roll, fmt.Errorf("list dice: %w", err)
	}
	// What is already on the roll from the preparer's retinue. While a control_leverage
	// winner exists the preparer cannot leverage their own, so this is the winner's.
	var onRoll []int64
	for _, d := range dice {
		if d.PlayerID == plan.PreparerID && d.LeveragedAssetID != nil {
			onRoll = append(onRoll, *d.LeveragedAssetID)
		}
	}
	// Settled is asked before the assets are looked at: a repeat names assets that are
	// leveraged now, and must not be refused for it.
	if resData.DemandLeverageFinalized {
		if !slices.Equal(sortedSet(assetIDs), sortedSet(onRoll)) {
			return roll, httpErr(http.StatusConflict, mdLeverageSettledMsg)
		}
		return roll, errMdAlreadySettled
	}
	if !rollIsOpen(&roll) {
		return roll, httpErr(http.StatusConflict, "roll is already resolved")
	}

	// The named assets and those already on the roll, locked in one query (by id).
	rows, err := tx.Q.LockAssetsByIDs(ctx, sortedSet(append(slices.Clone(assetIDs), onRoll...)))
	if err != nil {
		return roll, fmt.Errorf("lock assets: %w", err)
	}
	assetByID := make(map[int64]dbgen.Asset, len(rows))
	for _, a := range rows {
		assetByID[a.ID] = a
	}
	var add []dbgen.Asset
	for _, id := range sortedSet(assetIDs) {
		asset, found := assetByID[id]
		switch {
		case !found:
			return roll, httpErr(http.StatusNotFound, fmt.Sprintf("asset %d not found", id))
		case asset.OwnerID != plan.PreparerID:
			return roll, httpErr(http.StatusForbidden,
				fmt.Sprintf("asset %d does not belong to the target preparer", id))
		case asset.IsDestroyed:
			return roll, httpErr(http.StatusConflict, fmt.Sprintf("asset %d is destroyed", id))
		case slices.Contains(onRoll, id):
		case asset.IsLeveraged:
			// Only a non-leveraged asset gives a die (book p.19), as on the roll's own
			// leverage route.
			return roll, httpErr(http.StatusConflict, asset.Name+" is already leveraged")
		default:
			add = append(add, asset)
		}
	}

	if err := mdPutOnRoll(ctx, tx, plan, &roll, add); err != nil {
		return roll, err
	}
	resData.DemandLeverageFinalized = true

	broadcastEvent(ctx, tx.Manager, plan.GameID, demandEventLeverageSet, map[string]any{
		"plan_id":   plan.ID,
		"roll_id":   roll.ID,
		"asset_ids": assetIDs,
		"player_id": winnerID,
	})
	var names []string
	for _, id := range sortedSet(append(slices.Clone(assetIDs), onRoll...)) {
		asset := assetByID[id]
		names = append(names, assetMark(asset.ID, asset.Name))
	}
	mdLogLeverage(ctx, tx, plan, winnerID, names)
	return roll, nil
}

// mdPutOnRoll leverages the preparer's assets onto the plan's roll: a die each, and
// asset.leveraged, since demand.leverage_set makes a page reread the roll and the plan
// but not the assets.
func mdPutOnRoll(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, roll *dbgen.DiceRoll, assets []dbgen.Asset,
) error {
	for _, asset := range assets {
		if err := tx.Q.SetAssetLeveraged(ctx, dbgen.SetAssetLeveragedParams{
			ID: asset.ID, IsLeveraged: true,
		}); err != nil {
			return fmt.Errorf("leverage asset: %w", err)
		}
		broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventAssetLeveraged, model.AssetIDPayload{
			AssetID: asset.ID, PlayerID: plan.PreparerID,
		})
		// Target preparer's own dice would not be interference; these are
		// added on their behalf by the demand winner, so keep non-interference.
		if _, err := tx.Q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
			RollID:           roll.ID,
			PlayerID:         plan.PreparerID,
			IsInterference:   plan.PreparerID != roll.ActorID,
			LeveragedAssetID: &asset.ID,
		}); err != nil {
			return fmt.Errorf("add leverage die: %w", err)
		}
	}
	return nil
}

// mdLogLeverage narrates the control_leverage winner's decision.
func mdLogLeverage(ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, winnerID int64, names []string) {
	// The demand winner is spending the target's own assets against them — a
	// pointed, dramatic move worth narrating in the log.
	if len(names) > 0 {
		mdLog(ctx, tx, plan, model.SeverityImportant, fmt.Sprintf(
			"Holding the reins of %s's plan, %s forced %s into the roll against them.",
			playerDisplayName(ctx, tx.Q, plan.PreparerID),
			playerDisplayName(ctx, tx.Q, winnerID),
			strings.Join(names, ", ")))
	} else {
		// Leveraging none is a deliberate move (guaranteeing failure), so it
		// gets its own log line rather than passing silently.
		mdLog(ctx, tx, plan, model.SeverityImportant, fmt.Sprintf(
			"Holding the reins of %s's plan, %s leveraged none of their assets — leaving the roll to fail.",
			playerDisplayName(ctx, tx.Q, plan.PreparerID),
			playerDisplayName(ctx, tx.Q, winnerID)))
	}
}

// sortedSet returns ids sorted, each once.
func sortedSet(ids []int64) []int64 {
	out := slices.Clone(ids)
	slices.Sort(out)
	return slices.Compact(out)
}

// mdReleaseRoll is what follows a winner's committed decision: the roll they were
// holding may ready them and resolve, and the row state is sent. The decision is in, so
// nothing here fails the request: a failure is logged, and the winner's Ready button
// still works. It runs on a context that outlives the request. roll is nil when there is
// none for the winner to hold.
func mdReleaseRoll(ctx context.Context, deps *PlanDeps, gameID int64, roll *dbgen.DiceRoll, winnerID int64) {
	ctx = context.WithoutCancel(ctx)
	if roll != nil && rollIsOpen(roll) {
		if err := runAutoReadySweep(ctx, deps.Q, deps.Manager, roll, winnerID); err != nil {
			logFailure(ctx, "could not update ready state", err, "roll_id", roll.ID)
		}
		if err := maybeAutoResolve(ctx, deps.Q, deps.Manager, roll); err != nil {
			logFailure(ctx, "could not auto-resolve roll", err, "roll_id", roll.ID)
		}
	}
	// Clears the Make Demands row-state gate even when the roll didn't resolve yet (the
	// winner kept their own dice in hand, or there is no roll).
	broadcastRowState(ctx, deps.Q, deps.Manager, gameID)
}

// ── demand-retarget (Stage 4) ────────────────────────────────────────────────
//
// Mounted on the *target* plan: POST /api/plans/:planId/demand-retarget with
// body {"keep"?, "target_player_id"?, "target_asset_id"?, "partner_peer_id"?}
// (the last is a Clandestinely Liaise's new meeting peer). Callable only by the
// keep_or_change_target winner. With "keep": true the plan's target columns are
// left exactly as they are; otherwise the route re-validates the target plan's
// preparation rules with the proposed new values (treating the target plan's
// own preparer as the nominal player) before persisting. Only valid while the
// target plan has not yet resolved its roll.
//
// Either way the call is the winner's FINALIZE signal, exactly like
// /demand-leverage: it flips the plan's demand_retarget_finalized flag, after
// which the winner stops blocking the roll and readies normally. "Keep the
// current target" needs that explicit signal because the rules make keeping a
// real choice ("keep OR change"), and a kept target is indistinguishable from an
// untouched one — without a finalize the roll could auto-resolve the window shut
// before the winner ever acted (audit D5).
//
// Once stored, the same call again ("keep" after a keep, or the aim the plan
// already has) answers 200 and writes nothing; a different call that is still
// allowed is a new decision. The checks that can change, the aim, the flag and the line are one commit
// under the target plan's lock, pending plan or resolving.
func mdDemandRetargetHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType == model.PlanMakeDemands {
			respondErr(w, http.StatusBadRequest, "demand-retarget is mounted on the target plan, not the demand plan")
			return
		}
		if plan.Status != model.PlanPending && plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, mdRetargetResolvedMsg)
			return
		}

		ctx := r.Context()
		_, winners, err := DemandWinnersForTargetPlan(ctx, deps.Q, plan)
		if err != nil {
			respondInternalErr(w, r, "could not load demand winners", err)
			return
		}
		winnerID, ok := winners[gamepkg.DemandOptionKeepOrChangeTarget]
		if !ok || winnerID == 0 {
			respondErr(w, http.StatusConflict, "no keep_or_change_target winner on this plan")
			return
		}
		if player.ID != winnerID {
			respondErr(w, http.StatusForbidden, "only the keep_or_change_target winner may retarget")
			return
		}
		if !demandCanRetarget(plan.PlanType) {
			respondErr(w, http.StatusConflict,
				"keep_or_change_target is inert on this plan: it has no aim a demand could change")
			return
		}

		var body mdAim
		if err = json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		call := aimCall{aim: body, callerID: player.ID, winnerID: winnerID}
		if !body.Keep {
			if call.invalid, call.duelInitiative, err = mdPrejudgeAim(ctx, deps.Q, plan, body); err != nil {
				respondInternalErr(w, r, "could not check the new target", err)
				return
			}
		}
		players, err := deps.Q.GetPlayersByGame(ctx, plan.GameID)
		if err != nil {
			respondReadFailed(ctx, w, "could not load the players", err)
			return
		}
		ctx = withKnownPlayers(ctx, players...)

		var roll *dbgen.DiceRoll
		_, err = lockAndUpdatePlan(ctx, deps, plan.ID, neverCloseEvenPending,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				var lockedErr error
				roll, lockedErr = mdSettleAim(ctx, tx, locked, resData, call)
				return lockedErr
			})
		switch {
		case errors.Is(err, errPlanNotResolving):
			respondErr(w, http.StatusConflict, mdRetargetResolvedMsg)
			return
		case err != nil && !errors.Is(err, errMdAlreadySettled):
			respondHTTPErr(w, r, err)
			return
		}

		// Release the roll the winner was holding open, then let it resolve if
		// everyone else is in. Skipped for a target with no preparer-owned roll:
		// such a winner was never seeded as a blocker, and on a Propose Duel the
		// roll carries no participant rows at all (audit D7).
		if !mdTargetHasPreparerRoll(plan.PlanType) {
			roll = nil
		}
		mdReleaseRoll(ctx, deps, plan.GameID, roll, player.ID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":          plan.ID,
			"kept":             body.Keep,
			"target_player_id": body.TargetPlayerID,
			"target_asset_id":  body.TargetAssetID,
		})
	}
}

// aimCall is one demand-retarget call, with what was judged before the plan's lock.
type aimCall struct {
	aim                mdAim
	callerID, winnerID int64
	// invalid is why the preparation rules refuse the new aim (nil: they don't).
	invalid error
	// duelInitiative is who would declare first against a duel's new opponent.
	duelInitiative *int64
}

// mdPrejudgeAim judges a new aim before the plan's lock: the preparation rules read
// assets, players and what the plan declared when it was prepared, none of which the
// plan's lock protects. A refusal is returned apart from a failed read, to be answered
// under the lock, because a repeat of an aim already stored is answered 200 even if the
// rules would now refuse it.
func mdPrejudgeAim(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, aim mdAim,
) (invalid error, duelInitiative *int64, err error) {
	if invalid, err = mdJudgeAim(ctx, q, plan, aim); err != nil {
		return nil, nil, err
	}
	// A duel computed who declares first when it started resolving, from the
	// opponent it then had. Ranks cannot change while a plan resolves.
	if invalid == nil && plan.PlanType == model.PlanProposeDuel && aim.TargetPlayerID != nil {
		init, initErr := pduelInitiativeHolder(ctx, q, plan, *aim.TargetPlayerID)
		if initErr != nil {
			return nil, nil, fmt.Errorf("recompute duel initiative: %w", initErr)
		}
		duelInitiative = &init
	}
	return invalid, duelInitiative, nil
}

// mdSettleAim is the keep_or_change_target winner's decision, on the locked plan: it
// writes the new aim (none for a keep), posts the line and marks the decision made. It
// returns the plan's roll, nil when it has none, and errMdAlreadySettled for a repeat.
func mdSettleAim(
	ctx context.Context, tx *PlanDeps, plan *dbgen.Plan, resData *ResolutionData, call aimCall,
) (*dbgen.DiceRoll, error) {
	var roll *dbgen.DiceRoll
	found, rollErr := tx.Q.GetDiceRollByPlanID(ctx, &plan.ID)
	switch {
	case rollErr == nil:
		roll = &found
	case !isNoRows(rollErr):
		// "No roll yet" is not an error and not a closed window: the status guard
		// admits a pending plan, which by definition has no roll, and 7 of the 10
		// legal target types create no roll in OnResolve at all (audit D2).
		return nil, fmt.Errorf("read the plan's roll: %w", rollErr)
	}
	// The route's guard (ReAimOwedGuard) read the plan before this lock. The kickoff
	// holds the lock while it finds the target gone, so a call that waited for it
	// meets the pause here. Accepted, the preparer's re-aim would overwrite it.
	if resData.ReAim.ReAimOwed() {
		return roll, httpErr(http.StatusConflict, mdRetargetReaimOwedMsg)
	}
	body := call.aim
	if body.repeats(plan, resData) {
		return roll, errMdAlreadySettled
	}
	if err := mdRetargetOpen(ctx, tx.Q, plan, resData, call.winnerID); err != nil {
		return roll, err
	}
	// Stakes are locked once the roll has resolved.
	if roll != nil && !rollIsOpen(roll) {
		return roll, httpErr(http.StatusConflict, "target plan's roll has already resolved")
	}
	if !body.Keep {
		if err := mdMoveAim(ctx, tx.Q, plan, resData, call); err != nil {
			return roll, err
		}
		if err := recastPlanScene(ctx, tx.Q, tx.Manager, plan, false); err != nil {
			return roll, err
		}
	}
	resData.DemandRetargetFinalized = true
	resData.DemandRetargetKept = body.Keep

	broadcastEvent(ctx, tx.Manager, plan.GameID, demandEventRetargeted, map[string]any{
		"plan_id":          plan.ID,
		"kept":             body.Keep,
		"target_player_id": body.TargetPlayerID,
		"target_asset_id":  body.TargetAssetID,
		"player_id":        call.callerID,
	})
	mdLogRetarget(ctx, tx, plan, call.callerID, body.Keep, body.TargetPlayerID, body.PartnerPeerID)
	return roll, nil
}

// mdMoveAim writes a call's new aim on the locked plan, if the plan can take it now.
func mdMoveAim(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData, call aimCall,
) error {
	if plan.PlanType == model.PlanClandestinelyLiaise {
		if err := mdLiaiseReaimAllowed(ctx, q, plan, resData); err != nil {
			return err
		}
	}
	if call.invalid != nil {
		return call.invalid
	}
	return mdWriteAim(ctx, q, plan, resData, call.aim, call.duelInitiative)
}

// mdRetargetReaimOwedMsg is the 409 for a call on a plan paused for its preparer's re-aim.
const mdRetargetReaimOwedMsg = "this plan's target is gone — once its preparer has chosen a new one, " +
	"you can keep or change it"

// mdRetargetResolvedMsg is the 409 for a call that comes after the plan has resolved.
const mdRetargetResolvedMsg = "target plan has already resolved"

// mdAim is demand-retarget's request body.
type mdAim struct {
	// Keep is the explicit "leave the target exactly where it is" call —
	// a legitimate outcome the rules name, and the reason this route needs
	// a finalize signal at all.
	Keep           bool   `json:"keep"`
	TargetPlayerID *int64 `json:"target_player_id"`
	TargetAssetID  *int64 `json:"target_asset_id"`
	// PartnerPeerID is the new partner's meeting peer, which a Clandestinely
	// Liaise re-aim must name: a liaison is a meeting between two specific peers.
	PartnerPeerID *int64 `json:"partner_peer_id"`
}

// repeats reports whether the call is the decision already stored: a keep after a
// keep, or the aim the plan already has.
func (a mdAim) repeats(plan *dbgen.Plan, resData *ResolutionData) bool {
	if !resData.DemandRetargetFinalized {
		return false
	}
	if a.Keep {
		return resData.DemandRetargetKept
	}
	if !sameID(a.TargetPlayerID, plan.TargetPlayerID) || !sameID(a.TargetAssetID, plan.TargetAssetID) {
		return false
	}
	if plan.PlanType != model.PlanClandestinelyLiaise {
		return true
	}
	return resData.Liaise != nil && sameID(a.PartnerPeerID, resData.Liaise.PartnerPeerID)
}

// mdLogRetarget narrates both branches: "the demand changed nothing" is itself a
// beat the table should see, not silence.
func mdLogRetarget(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	winnerID int64,
	kept bool,
	newPartnerID, partnerPeerID *int64,
) {
	if kept {
		mdLog(ctx, deps, plan, model.SeverityImportant, fmt.Sprintf(
			"%s let %s's %s stand exactly as aimed.",
			playerDisplayName(ctx, deps.Q, winnerID),
			playerDisplayName(ctx, deps.Q, plan.PreparerID), planLabel(plan.PlanType)))
		return
	}
	msg := fmt.Sprintf(
		"%s re-aimed %s's %s under their demand.",
		playerDisplayName(ctx, deps.Q, winnerID),
		playerDisplayName(ctx, deps.Q, plan.PreparerID), planLabel(plan.PlanType))
	// A liaison is announced to the whole table with both meeting peers named when
	// it is prepared, so naming the new partner's peer here reveals nothing new.
	if plan.PlanType == model.PlanClandestinelyLiaise && partnerPeerID != nil && newPartnerID != nil {
		msg += fmt.Sprintf(" It is now a meeting with %s, who brings %s.",
			playerDisplayName(ctx, deps.Q, *newPartnerID), assetDisplayName(ctx, deps.Q, *partnerPeerID))
	}
	mdLog(ctx, deps, plan, model.SeverityImportant, msg)
}

// mdRetargetOpen reports, as an error to answer with, whether the
// keep_or_change_target option may still change anything on the locked plan (nil:
// it may). The option is live only on the plans that have a "who" (principle 9,
// demandCanRetarget). A duel or liaison settles its aim before its first step, then
// the route closes: once stakes are down, who the opponent is can no longer change.
// (A preparer who won the option and never finalized keeps re-aiming freely until
// the first step.)
func mdRetargetOpen(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
	winnerID int64,
) error {
	if !demandAimSettlesFirst(plan.PlanType) {
		return nil
	}
	locked, err := demandAimLocked(ctx, q, plan, resData)
	if err != nil {
		return fmt.Errorf("check the plan's aim: %w", err)
	}
	if locked || (resData.DemandRetargetFinalized && winnerID != plan.PreparerID) {
		return httpErr(http.StatusConflict, "this plan's aim is already settled")
	}
	return nil
}

// mdJudgeAim re-validates a re-aimed target plan. It runs the target plan type's own
// ValidatePreparation with the proposed values, standing the plan's preparer in
// as the nominal player, so a demand winner cannot aim a plan somewhere its
// preparer never could have. invalid is the refusal to answer with; err is a read
// that failed.
//
// Everything the plan already declared is replayed into the context alongside
// the new target — the notes column, Make Introductions' peer count,
// Clandestinely Liaise's two meeting peers. The validator is re-judging THIS
// plan with only its aim changed, so withholding those fields just makes it
// reject the plan's own settled state: an empty Notes alone 400s a re-aim of
// Spread Rumors, Propose Decree, Seek Answers, Chronicle Histories, Propose Duel
// and Host Festivity — including the rulebook's own worked example for this
// option ("if it's Spread Rumors… make it a rumor about a different character").
//
// This does not let the winner CHANGE any of that declared content beyond what
// the new aim forces: a liaison's new partner brings a meeting peer of their own.
// Anything else is a separate, deferred question (audit D12).
func mdJudgeAim(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, aim mdAim,
) (invalid, err error) {
	targetHandler, ok := GetHandler(plan.PlanType)
	if !ok {
		return nil, fmt.Errorf("plan %d: no handler for %q", plan.ID, plan.PlanType)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return nil, fmt.Errorf("load game: %w", err)
	}
	preparer, err := q.GetPlayerByID(ctx, plan.PreparerID)
	if err != nil {
		return nil, fmt.Errorf("load target preparer: %w", err)
	}
	vc := &ValidationContext{
		Q:              q,
		Game:           &game,
		Player:         &preparer,
		TargetPlayerID: aim.TargetPlayerID,
		TargetAssetID:  aim.TargetAssetID,
	}
	resData := loadResolutionData(plan.ResolutionData)
	mdReplayDeclared(vc, plan, &resData, aim.PartnerPeerID)
	if _, errMsg := targetHandler.ValidatePreparation(ctx, vc); errMsg != "" {
		return httpErr(http.StatusBadRequest, "retarget invalid: "+errMsg), nil
	}
	return nil, nil
}

// mdWriteAim writes a re-aim that has been judged, on the locked plan: the target
// columns and whatever the plan's state holds about them (saved by the lock's own save).
func mdWriteAim(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	resData *ResolutionData,
	aim mdAim,
	duelInitiative *int64,
) error {
	if err := setPlanTargets(ctx, q, dbgen.SetPlanTargetsParams{
		ID:             plan.ID,
		TargetPlayerID: aim.TargetPlayerID,
		TargetAssetID:  aim.TargetAssetID,
	}); err != nil {
		return fmt.Errorf("update plan targets: %w", err)
	}
	plan.TargetPlayerID, plan.TargetAssetID = aim.TargetPlayerID, aim.TargetAssetID
	// The liaison follows its new partner: the stored partner and meeting peer are
	// what every later step reads, not the plan's target column.
	if plan.PlanType == model.PlanClandestinelyLiaise && aim.TargetPlayerID != nil {
		ld := resData.EnsureLiaise()
		ld.PartnerID, ld.PartnerPeerID = aim.TargetPlayerID, aim.PartnerPeerID
	}
	if duel := resData.Duel; plan.PlanType == model.PlanProposeDuel && duelInitiative != nil &&
		duel != nil && duel.Phase == duelPhaseSetup {
		duel.InitiativePlayerID = duelInitiative
	}
	return nil
}

// mdLiaiseReaimAllowed reports, as an error to answer with, whether a liaison may
// be re-aimed to a new partner right now (nil: it may). Two conditions:
//   - The plan is resolving. The new partner's meeting peer is checked once, at
//     the re-aim, and nothing re-checks it at resolve; a pending plan would carry
//     it across rows of play unchecked. (Keeping the aim has no such limit.)
//   - The preparer's own meeting peer is still live. Re-validating the plan replays
//     it, and a refusal about it would otherwise read as the re-aimer's mistake.
func mdLiaiseReaimAllowed(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, resData *ResolutionData,
) error {
	if plan.Status != model.PlanResolving {
		return httpErr(http.StatusConflict,
			"a liaison can be re-aimed only once it is resolving; until then it can only be kept")
	}
	if ld := resData.Liaise; ld != nil {
		if msg := clValidateMeetingPeer(ctx, q, plan.PreparerID, ld.PreparerPeerID, "the preparer's"); msg != "" {
			return httpErr(http.StatusBadRequest,
				"retarget invalid: "+msg+", so this liaison can only be kept, not re-aimed")
		}
	}
	return nil
}

// mdReplayDeclared copies what the plan already declared into the validation
// context, so the validator re-judges the plan with only its aim changed.
func mdReplayDeclared(vc *ValidationContext, plan *dbgen.Plan, resData *ResolutionData, partnerPeerID *int64) {
	if plan.PreparationNotes != nil {
		vc.Notes = *plan.PreparationNotes
	}
	if mi := resData.MakeIntroductions; mi != nil {
		vc.PeerCount = mi.PeerCount
	}
	if ld := resData.Liaise; ld != nil {
		vc.PreparerPeerID = ld.PreparerPeerID
		vc.PartnerPeerID = ld.PartnerPeerID
		// The old partner's peer belongs to the old partner: the Make Demands winner names the
		// new partner's, and it is checked against the board as it stands now.
		if plan.PlanType == model.PlanClandestinelyLiaise {
			vc.PartnerPeerID = partnerPeerID
		}
	}
}
