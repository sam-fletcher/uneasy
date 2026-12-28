package handler

// handler/plan_propose_decree_routes.go — HTTP route handlers for Propose
// Decree's council/debate/amendment/enactment sub-flow (the ExtraRoutes
// registered in plan_propose_decree.go). See that file for the plan's
// contract implementation and full lifecycle doc.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── Start Debate ────────────────────────────────────────────────────────────

// pdStartDebateHandler handles POST /api/plans/:planId/start-debate.
//
// The preparer finalizes the decree's text (pre-populated from their preparation
// notes, editable here) and opens the council debate. This is a required pre-roll
// step: the finalized text becomes the law body at enactment, and the signatory
// cannot call the roll until the debate has been opened (and every eligible
// player has decided). Opening the debate posts the proposed law to the chat to
// seed discussion. Only the preparer may do this, once.
//
// Request body: {"text": "the finalized decree body"}
func pdStartDebateHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "start-debate is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}
		var body struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.Text) == "" {
			respondErr(w, http.StatusBadRequest, "text (the finalized decree body) is required")
			return
		}
		text, ok := textField(w, "text", body.Text, maxLongTextLen)
		if !ok {
			return
		}

		ctx := r.Context()
		err := updatePlanLocked(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				if player.ID != locked.PreparerID {
					return httpErr(http.StatusForbidden, "only the preparer may open the debate")
				}
				pd := resData.EnsureProposeDecree()
				// The kickoff sends plan.resolving before it saves the council, with no lock
				// (startPlanResolution), so a debate opened in that gap would be erased by that save.
				if pd.SignatoryID == nil {
					return httpErr(http.StatusConflict, "the council is still being seated: try again in a moment")
				}
				if pd.DebateStarted {
					return httpErr(http.StatusConflict, "the debate has already been opened")
				}
				pd.LawText = text
				pd.DebateText = text
				pd.DebateStarted = true

				broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventDecreeDebateStarted,
					model.DecreeCouncilJoinedPayload{PlanID: locked.ID, PlayerID: player.ID})
				pdLog(ctx, tx, locked, model.SeverityImportant,
					fmt.Sprintf("%s opened the council debate on the proposed decree:\n\n%s",
						playerDisplayName(ctx, tx.Q, player.ID), curlyQuote(pd.LawText)))
				return nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"law_text":  text,
			"debate_on": true,
		})
	}
}

// pdDebateNotOpenMsg is the 409 a joiner gets before the preparer has stated the
// decree. RULINGS "Plans in general" (the game waits on one step at a time) and
// Propose Decree: the book numbers the pre-roll, state the decree (1) then the
// others may join (2), p.47, and a joiner leverages for or against final text.
const pdDebateNotOpenMsg = "the preparer has not stated the decree yet: join or decline once the debate is open"

// ── Join Council ──────────────────────────────────────────────────────────────

// pdJoinCouncilHandler handles POST /api/plans/:planId/join-council.
//
// A player joins the council by leveraging exactly ONE of their assets at this
// stage (it becomes a die for the roll). More assets can be leveraged normally
// once the roll is open — the council step is just the cost of a seat. Eligible
// players: anyone ranked BELOW the preparer on the power track (the "other
// players" of pre-roll rule 2). Everyone ranked above the preparer — including
// whoever sits highest on the track, and the monarchOwner at any rank — is
// already auto-seated for free.
//
// Joining and declining (decline-council) are the two ways an eligible player
// records their pre-roll decision; an eligible player who has already joined or
// declined cannot join again.
//
// Joining does NOT change the signatory: it was fixed when the council was
// seated (OnResolve), and an eligible joiner is always ranked below the
// preparer, so they can never out-rank the sitting signatory. Joining just
// adds a member and the one die they leverage in.
//
// Request body: {"asset_ids": [N]}  (exactly one)
func pdJoinCouncilHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "join-council is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			AssetIDs []int64 `json:"asset_ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.AssetIDs) != 1 {
			respondErr(w, http.StatusBadRequest,
				"exactly one asset_id is required to join the council (more can be leveraged once the roll is open)")
			return
		}

		ctx := r.Context()

		// Determine preparer's power rank.
		preparerRank, err := playerRankInCategory(ctx, deps.Q, plan.GameID, plan.PreparerID, model.CategoryPower)
		if err != nil {
			respondInternalErr(w, r, "could not determine preparer power rank", err)
			return
		}

		// Check if the joining player is the preparer themselves — they're already in.
		if player.ID == plan.PreparerID {
			respondErr(w, http.StatusConflict, "the preparer is already in the council")
			return
		}

		// Determine the joiner's power rank.
		joinerRank, err := playerRankInCategory(ctx, deps.Q, plan.GameID, player.ID, model.CategoryPower)
		if err != nil {
			respondInternalErr(w, r, "could not determine your power rank", err)
			return
		}

		// Eligibility: the leverage-to-join path is for the "other players" — those
		// ranked BELOW the preparer on power (higher rank number). The Monarch and
		// everyone ranked above the preparer are already auto-seated for free at
		// OnResolve, so they have no reason (and no route) to leverage in.
		if joinerRank <= preparerRank {
			respondErr(w, http.StatusForbidden,
				"only players ranked below the preparer on power may leverage to join the council")
			return
		}

		// One transaction under the plan's row lock (pdJoinCouncilInTx): the guards
		// below are re-read from the locked row, and the asset's leverage, the die and
		// the seat are one step. Two joins at once each see the other's seat, and a join
		// refused for any reason rolls the asset and the die back with it, so nobody pays
		// for a seat they do not hold. The events and the log wait for the commit.
		var join pdJoinOutcome
		err = deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			join, inErr = pdJoinCouncilInTx(ctx, tx.Q, plan.ID, player.ID, body.AssetIDs[0])
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		pd := join.pd

		// Tell the table about the leverage now that it has committed: sent from inside
		// the transaction, a join that rolled back would have shown other players an
		// asset leveraged that never was.
		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventAssetLeveraged, model.AssetIDPayload{
			AssetID:  body.AssetIDs[0],
			PlayerID: player.ID,
		})

		// Add the joiner's main character as a plan-scene peer (adr/CHAT_OVERHAUL_PLAN.md
		// Phase 5) so they can speak in character for the rest of the council
		// meeting — a no-op if this plan never opened one.
		if scene, sErr := loadActiveScene(ctx, deps.Q, plan.GameID); sErr == nil && scene != nil {
			AddPlanSceneParticipant(ctx, deps.Q, deps.Manager, scene, player.ID)
		}

		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventDecreeCouncilJoined, model.DecreeCouncilJoinedPayload{
			PlanID:      plan.ID,
			PlayerID:    player.ID,
			SignatoryID: *pd.SignatoryID,
		})

		pdLog(
			ctx,
			deps,
			plan,
			model.SeverityDefault,
			fmt.Sprintf("%s leveraged into the council, bringing a die to the roll.",
				playerDisplayName(ctx, deps.Q, player.ID)),
		)

		// The waiting-on bar names the eligible players who still owe a join/decline
		// decision; recompute and rebroadcast the row state now that one decided.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":      plan.ID,
			"player_id":    player.ID,
			"signatory_id": *pd.SignatoryID,
			"council":      pd.SignatoryPlayerIDs,
		})
	}
}

// pdJoinOutcome is what a committed join leaves for the response: the council as
// saved.
type pdJoinOutcome struct {
	pd *gamepkg.ProposeDecreeResolutionData
}

// pdJoinCouncilInTx is the join's transaction (q is on it): lock the plan, check
// the decision is still open on the row as it now stands, then leverage the asset,
// mint the die and seat the joiner. A refusal comes back as an *httpError, which
// rolls everything back.
//
// Each leveraged asset provides one die "to help or interfere when the roll comes"
// (pre-roll rule 2): the asset is marked leveraged (the join cost) and an ephemeral
// 'decree' banked die is minted for the joiner to spend during the roll's leverage
// stage. Any decree die left unspent is discarded when the law is enacted
// (ApplyChoice).
func pdJoinCouncilInTx(
	ctx context.Context, q *dbgen.Queries, planID, playerID, assetID int64,
) (pdJoinOutcome, error) {
	locked, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return pdJoinOutcome{}, fmt.Errorf("lock plan: %w", err)
	}
	if locked.Status != model.PlanResolving {
		return pdJoinOutcome{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(locked.ResolutionData)
	pd := resData.EnsureProposeDecree()

	// An eligible player decides once. If they have already joined or declined,
	// they cannot join again (this also guards the auto-seated monarchOwner, who
	// is below the preparer on rank but already sits on the council).
	if slices.Contains(pd.SignatoryPlayerIDs, playerID) {
		return pdJoinOutcome{}, httpErr(http.StatusConflict, "you are already on the council")
	}
	if slices.Contains(pd.DeclinedPlayerIDs, playerID) {
		return pdJoinOutcome{}, httpErr(http.StatusConflict, "you have already declined to join the council")
	}
	if !pd.DebateStarted {
		return pdJoinOutcome{}, httpErr(http.StatusConflict, pdDebateNotOpenMsg)
	}

	asset, err := q.GetAssetByID(ctx, assetID)
	if err != nil {
		return pdJoinOutcome{}, lookupErr(ctx, err, http.StatusNotFound, fmt.Sprintf("asset %d not found", assetID))
	}
	if asset.GameID != locked.GameID {
		return pdJoinOutcome{}, httpErr(http.StatusBadRequest, "asset does not belong to this game")
	}
	if asset.OwnerID != playerID {
		return pdJoinOutcome{}, httpErr(http.StatusForbidden, "you do not own this asset")
	}
	if asset.IsLeveraged {
		return pdJoinOutcome{}, httpErr(http.StatusConflict, fmt.Sprintf("asset %d is already leveraged", assetID))
	}
	if err := q.SetAssetLeveraged(ctx, dbgen.SetAssetLeveragedParams{
		ID:          assetID,
		IsLeveraged: true,
	}); err != nil {
		return pdJoinOutcome{}, fmt.Errorf("could not leverage asset: %w", err)
	}
	if _, err := q.CreateBankedDie(ctx, dbgen.CreateBankedDieParams{
		GameID:   locked.GameID,
		PlayerID: playerID,
		Source:   decreeBankedDieSource,
	}); err != nil {
		return pdJoinOutcome{}, fmt.Errorf("could not create council die: %w", err)
	}

	// Add to council. The signatory does NOT move: it was fixed when the
	// council was seated (OnResolve), and joining cannot change it. A joiner is
	// by eligibility ranked below the preparer, so they can never out-rank the
	// sitting signatory; and the game's linear async flow offers no chance to
	// depose the monarch between seating and the roll. So joining only adds a
	// member and their one die.
	pd.SignatoryPlayerIDs = append(pd.SignatoryPlayerIDs, playerID)
	// Remember which asset bought the seat, for the council list. The route
	// takes exactly one (len checked by the caller), so one entry per joiner.
	pd.CouncilLeverage = append(pd.CouncilLeverage, gamepkg.CouncilLeverage{
		PlayerID: playerID,
		AssetID:  assetID,
	})
	if err := saveResolutionData(ctx, q, planID, resData); err != nil {
		return pdJoinOutcome{}, fmt.Errorf("could not save council data: %w", err)
	}
	return pdJoinOutcome{pd: pd}, nil
}

// ── Decline Council ────────────────────────────────────────────────────────────

// pdDeclineCouncilHandler handles POST /api/plans/:planId/decline-council.
//
// An eligible player (ranked below the preparer on power, not auto-seated)
// records that they will NOT join the council. Declining is the counterpart to
// join-council: the signatory cannot call the roll until every eligible player
// has either joined or declined, and the waiting-on bar names whoever still
// owes that decision. No assets are leveraged.
func pdDeclineCouncilHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "decline-council is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		ctx := r.Context()

		if player.ID == plan.PreparerID {
			respondErr(w, http.StatusConflict, "the preparer cannot decline their own council")
			return
		}

		preparerRank, err := playerRankInCategory(ctx, deps.Q, plan.GameID, plan.PreparerID, model.CategoryPower)
		if err != nil {
			respondInternalErr(w, r, "could not determine preparer power rank", err)
			return
		}
		declinerRank, err := playerRankInCategory(ctx, deps.Q, plan.GameID, player.ID, model.CategoryPower)
		if err != nil {
			respondInternalErr(w, r, "could not determine your power rank", err)
			return
		}
		if declinerRank <= preparerRank {
			respondErr(w, http.StatusForbidden,
				"only players ranked below the preparer on power decide whether to join the council")
			return
		}

		// The same one-transaction shape as the join, so a decline and a join at once
		// cannot lose each other's write.
		var pd *gamepkg.ProposeDecreeResolutionData
		err = deps.InTx(ctx, func(tx *PlanDeps) error {
			locked, inErr := tx.Q.LockPlanForUpdate(ctx, plan.ID)
			if inErr != nil {
				return fmt.Errorf("lock plan: %w", inErr)
			}
			if locked.Status != model.PlanResolving {
				return httpErr(http.StatusConflict, "plan is not in resolving status")
			}
			resData := loadResolutionData(locked.ResolutionData)
			pd = resData.EnsureProposeDecree()
			if slices.Contains(pd.SignatoryPlayerIDs, player.ID) {
				return httpErr(http.StatusConflict, "you are already on the council")
			}
			if slices.Contains(pd.DeclinedPlayerIDs, player.ID) {
				return httpErr(http.StatusConflict, "you have already declined to join the council")
			}
			if !pd.DebateStarted {
				return httpErr(http.StatusConflict, pdDebateNotOpenMsg)
			}
			pd.DeclinedPlayerIDs = append(pd.DeclinedPlayerIDs, player.ID)
			if inErr = saveResolutionData(ctx, tx.Q, plan.ID, resData); inErr != nil {
				return fmt.Errorf("could not save your decision: %w", inErr)
			}
			return nil
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		broadcastEvent(
			ctx,
			deps.Manager,
			plan.GameID,
			model.EventDecreeCouncilDeclined,
			model.DecreeCouncilJoinedPayload{
				PlanID:   plan.ID,
				PlayerID: player.ID,
			},
		)
		pdLog(ctx, deps, plan, model.SeverityDefault,
			fmt.Sprintf("%s declined to join the council.", playerDisplayName(ctx, deps.Q, player.ID)))
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"player_id": player.ID,
			"declined":  pd.DeclinedPlayerIDs,
		})
	}
}

// pdPendingDeciders returns the eligible players (ranked below the preparer on
// power) who have neither joined the council nor declined — the players the
// table is waiting on during the council meeting. Auto-seated members (the
// monarchOwner, anyone above the preparer) are already in SignatoryPlayerIDs and
// so never appear here.
func pdPendingDeciders(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	pd *gamepkg.ProposeDecreeResolutionData,
) ([]int64, error) {
	preparerRank, err := playerRankInCategory(ctx, q, plan.GameID, plan.PreparerID, model.CategoryPower)
	if err != nil {
		return nil, fmt.Errorf("preparer power rank: %w", err)
	}
	ranks, err := q.ListRankingsByGame(ctx, plan.GameID)
	if err != nil {
		return nil, fmt.Errorf("list rankings: %w", err)
	}
	var pending []int64
	for _, rk := range ranks {
		if rk.Category != model.CategoryPower || rk.PlayerID == nil {
			continue
		}
		id := *rk.PlayerID
		if rk.Rank <= preparerRank {
			continue // preparer or higher power: auto-seated, no decision owed
		}
		if slices.Contains(pd.SignatoryPlayerIDs, id) || slices.Contains(pd.DeclinedPlayerIDs, id) {
			continue // already joined or declined
		}
		pending = append(pending, id)
	}
	return pending, nil
}

// ── Call Roll ─────────────────────────────────────────────────────────────────

// pdCallRollHandler handles POST /api/plans/:planId/call-roll.
//
// The signatory closes the council meeting and triggers the dice roll.
// Only the current signatory may call the roll.
func pdCallRollHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "call-roll is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		ctx := r.Context()

		// Every guard is checked here for an early answer and again on the locked row,
		// where the roll, its dice and participants and the log line are one transaction
		// (castPlanRoll): a failure leaves the debate as it was, and the retry rolls.
		callGuards := func(
			tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData,
		) error {
			pd := resData.ProposeDecree
			if pd == nil || pd.SignatoryID == nil || *pd.SignatoryID != player.ID {
				return httpErr(http.StatusForbidden, "only the current signatory may call the roll")
			}
			// The debate must be open before it can be closed: the preparer finalizes
			// the decree's text and opens discussion (start-debate) first.
			if !pd.DebateStarted {
				return httpErr(http.StatusConflict,
					"the preparer must open the debate before the roll can be called")
			}
			// The council meeting must conclude first: every eligible player has to
			// join or decline before the signatory may close discussion and roll.
			pending, perr := pdPendingDeciders(ctx, tx.Q, locked, pd)
			if perr != nil {
				return fmt.Errorf("could not check council decisions: %w", perr)
			}
			if len(pending) > 0 {
				return httpErr(http.StatusConflict,
					"every eligible player must join or decline before the roll can be called")
			}
			return nil
		}
		early := loadResolutionData(plan.ResolutionData)
		if err := callGuards(deps, plan, &early); err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if rolled, rollErr := planHasRoll(ctx, deps.Q, plan.ID); rollErr != nil || rolled {
			respondLookup(ctx, w, rollErr, http.StatusConflict, "a roll has already been created for this plan")
			return
		}

		roll, err := castPlanRoll(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) (*dbgen.DiceRoll, error) {
				if err := callGuards(tx, locked, resData); err != nil {
					return nil, err
				}
				g, err := tx.Q.GetGameByID(ctx, locked.GameID)
				if err != nil {
					return nil, fmt.Errorf("could not load game: %w", err)
				}
				difficulty, err := pdHandler{}.ComputeDifficulty(ctx, tx.Q, locked, resData)
				if err != nil {
					return nil, fmt.Errorf("could not compute difficulty: %w", err)
				}
				// The preparer is the actor; the roll uses preparer's dice.
				roll, err := createPlanRoll(ctx, tx.Q, tx.Manager, &g, locked, difficulty, locked.PreparerID)
				if err != nil {
					return nil, fmt.Errorf("could not create dice roll: %w", err)
				}
				pdLog(
					ctx,
					tx,
					locked,
					model.SeverityDefault,
					fmt.Sprintf("%s declared the debate over and calls for the dice roll.",
						playerDisplayName(ctx, tx.Q, player.ID)),
				)
				return roll, nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID,
			"roll":    roll,
		})
	}
}

// ── Amend Decree (mar) ────────────────────────────────────────────────────────

// pdAmendDecreeHandler handles POST /api/plans/:planId/amend-decree.
//
// On a marred decree, the non-preparer council members rewrite the law body in
// turn, lowest power first (the order computed at enact). Each amender submits
// the full revised body, which replaces the law's text; the next amender works
// from that output. Only the current NextAmender() may submit.
//
// Request body: {"text": "the revised full law body"}
func pdAmendDecreeHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "amend-decree is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			Text string `json:"text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		text, ok := textField(w, "text", body.Text, maxLongTextLen)
		if !ok {
			return
		}
		if text == "" {
			respondErr(w, http.StatusBadRequest, "text (the revised law body) is required")
			return
		}

		ctx := r.Context()
		var next int64
		var remaining int
		err := updatePlanLocked(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				pd := resData.EnsureProposeDecree()
				if err := pdAmendTurnErr(pd, player.ID); err != nil {
					return err
				}
				// The law isn't enacted yet — amend the working body in resolution_data.
				// It becomes the law row's text at enactment.
				pd.LawText = text
				pd.AmendedBy = append(pd.AmendedBy, player.ID)
				next, remaining = pd.NextAmender(), len(pd.AmendmentOrder)-len(pd.AmendedBy)

				pdLog(ctx, tx, locked, model.SeverityDefault,
					fmt.Sprintf("%s amended the decree to read:\n\n%s",
						playerDisplayName(ctx, tx.Q, player.ID), curlyQuote(pd.LawText)))
				// No law row yet; non-actors refetch the plan to see the revised body.
				broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventPlanChoiceApplied,
					model.PlanChoiceAppliedPayload{PlanID: locked.ID})
				return nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"amended":   player.ID,
			"next":      next,
			"remaining": remaining,
		})
	}
}

// pdAmendTurnErr refuses a turn that isn't playerID's to take, on the locked row: the
// decree not yet resolved, the amendments finished, or another member's turn.
func pdAmendTurnErr(pd *gamepkg.ProposeDecreeResolutionData, playerID int64) error {
	if !pd.OutcomeApplied() {
		return httpErr(http.StatusConflict, "the decree has not been resolved yet")
	}
	switch next := pd.NextAmender(); next {
	case playerID:
		return nil
	case 0:
		return httpErr(http.StatusConflict, "the council has finished amending the law")
	default:
		return httpErr(http.StatusConflict, "it is not your turn to amend the law")
	}
}

// ── Skip Amend (mar) ──────────────────────────────────────────────────────────

// pdSkipAmendHandler handles POST /api/plans/:planId/skip-amend.
//
// The rules let each council member amend the marred law "at will" — i.e. they
// may decline. This advances the amendment chain past the current amender
// WITHOUT changing the law's text, so a member content with the current wording
// can pass. The table still pauses on each member in turn (their explicit pass
// is required); only the current NextAmender() may skip.
func pdSkipAmendHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "skip-amend is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		ctx := r.Context()
		var next int64
		var remaining int
		err := updatePlanLocked(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				pd := resData.EnsureProposeDecree()
				if err := pdAmendTurnErr(pd, player.ID); err != nil {
					return err
				}
				pd.AmendedBy = append(pd.AmendedBy, player.ID)
				next, remaining = pd.NextAmender(), len(pd.AmendmentOrder)-len(pd.AmendedBy)

				pdLog(ctx, tx, locked, model.SeverityDefault,
					fmt.Sprintf("%s left the decree's text unchanged.", playerDisplayName(ctx, tx.Q, player.ID)))
				return nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"skipped":   player.ID,
			"next":      next,
			"remaining": remaining,
		})
	}
}

// ── Set Addendum ──────────────────────────────────────────────────────────────

// pdSetAddendumHandler handles POST /api/plans/:planId/set-addendum.
//
// The signatory records their rider — an "and"/"but" connector plus free text,
// both required (a blank addendum is refused with a 400). This is a required step
// (AddendumPlaced), and it comes immediately BEFORE enactment: the preparer then enacts the
// law (enact-law), which writes the law row carrying this addendum. Keeping the
// addendum a distinct, signatory-only step means the preparer sees the final law
// text (body + amendments + addendum) when authoring the resource. Only valid
// once the decree is resolved (make-choice) and, on a mar, the council has
// finished amending.
//
// Request body: {"connector": "and"|"but", "addendum": "free text"}
func pdSetAddendumHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "set-addendum is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			Connector string `json:"connector"`
			Addendum  string `json:"addendum"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		addendum, ok := textField(w, "addendum", body.Addendum, maxLongTextLen)
		if !ok {
			return
		}
		// The addendum is required, on a make and on a mar: the law goes into place
		// "after the signatory adds an addendum" (book p.47; rulings, Propose
		// Decree, owner 2026-11-26). A blank is refused, so the connector always
		// has text to join.
		if addendum == "" {
			respondErr(w, http.StatusBadRequest, "the signatory's addendum is required")
			return
		}
		if body.Connector != "and" && body.Connector != "but" {
			respondErr(w, http.StatusBadRequest, "connector must be 'and' or 'but'")
			return
		}

		ctx := r.Context()
		demand, err := pdReadDemand(ctx, deps.Q, plan)
		if err != nil {
			respondInternalErr(w, r, "could not read the plan's Make Demands", err)
			return
		}

		err = updatePlanLocked(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				pd := resData.EnsureProposeDecree()
				// The signatory records the addendum. When the signatory IS the preparer, a
				// Make Demands perform_steps winner stands in for them (and the preparer is
				// locked out) — actsFor is the single source of truth. When the signatory is a
				// higher-power third party (monarch / highest-power member), only they may sign:
				// perform_steps replaces the preparer's role, never a third party's.
				sigIsPreparer := pd.SignatoryID != nil && *pd.SignatoryID == locked.PreparerID
				authorized := pd.SignatoryID != nil && *pd.SignatoryID == player.ID
				if sigIsPreparer {
					authorized = actsFor(locked, demand.standIn, player.ID)
				}
				if !authorized {
					return httpErr(http.StatusForbidden, "only the current signatory (or, when they are the "+
						"preparer, a demand's perform-steps winner) may set the addendum")
				}
				if !pd.OutcomeApplied() {
					return httpErr(http.StatusConflict, "the decree has not been resolved yet")
				}
				if pd.AddendumPlaced {
					return httpErr(http.StatusConflict, "the addendum has already been placed")
				}
				if pd.NextAmender() != 0 {
					return httpErr(http.StatusConflict,
						"the council must finish amending before the addendum is placed")
				}

				pd.Addendum = addendum
				pd.AddendumConnector = body.Connector
				pd.AddendumPlaced = true
				pd.AddendumAuthorID = player.ID // who may edit it (see pdEnactLaw)

				// The signatory's seat acts: when that is the preparer and a Make Demands winner
				// signed for them, the line reads "At bob's demand, alice placed …". A
				// third-party signatory signs in their own role, so no prefix.
				signatoryName := playerDisplayName(ctx, tx.Q, *pd.SignatoryID)
				if by := demand.demander(locked); sigIsPreparer && by != 0 {
					signatoryName = demandPrefix(ctx, tx.Q, by) + signatoryName
				}
				pdLog(ctx, tx, locked, model.SeverityDefault,
					fmt.Sprintf("%s placed the signatory's addendum at the end of the law: %s",
						signatoryName, curlyQuote(*pdComposeAddendum(pd))))

				// The law is not enacted here — the preparer enacts it (enact-law). Nudge
				// non-acting clients to refetch the updated sub-phase.
				broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventPlanChoiceApplied,
					model.PlanChoiceAppliedPayload{PlanID: locked.ID})
				return nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"plan_id":   plan.ID,
			"addendum":  addendum,
			"connector": body.Connector,
		})
	}
}

// ── Enact Law ───────────────────────────────────────────────────────────────

// pdEnactLawHandler handles POST /api/plans/:planId/enact-law.
//
// The preparer enacts the passed decree — the plan's terminal action. It writes
// the law row (carrying the body, any amendments, and the signatory's addendum)
// and, on a make, creates the resource asset NAMED IN THIS SAME CALL (the rules
// grant the proposer "what you gain"; authoring it here, with the final law in
// view, keeps creation and naming a single transaction — no placeholder). The
// plan then auto-resolves (AutoCompleteAfterChoice) in that same transaction, so
// there is no separate Complete step.
//
// Request body (make only): {"resource_name": "the resource's name"}
func pdEnactLawHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanProposeDecree {
			respondErr(w, http.StatusBadRequest, "enact-law is only for Propose Decree")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			ResourceName       string   `json:"resource_name"`
			ResourceMarginalia []string `json:"resource_marginalia"`
		}
		// A body is optional on a mar (no asset); required on a make. An empty one (io.EOF)
		// reads as none; half a body is refused, not read as a mar's missing asset.
		if !decodeOptionalBody(w, r, &body) {
			return
		}
		resourceName, ok := textField(w, "resource_name", body.ResourceName, maxAssetNameLen)
		if !ok {
			return
		}

		ctx := r.Context()
		demand, err := pdReadDemand(ctx, deps.Q, plan)
		if err != nil {
			respondInternalErr(w, r, "could not read the plan's Make Demands", err)
			return
		}

		var lawID *int64
		closed, err := updatePlanLockedClosing(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, resData *ResolutionData) error {
				err := pdEnactInTx(ctx, tx, locked, resData, player.ID, demand, resourceName, body.ResourceMarginalia)
				if err != nil {
					return err
				}
				lawID = resData.ProposeDecree.LawID
				return nil
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// The decree is fully written, so the move above resolved it (no separate Complete
		// click). Should it ever stay open, the others are still told to refetch.
		if closed == nil {
			broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventPlanChoiceApplied, model.PlanChoiceAppliedPayload{
				PlanID: plan.ID,
			})
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id":  plan.ID,
			"law_id":   lawID,
			"resolved": closed != nil,
		})
	}
}

// pdEnactInTx is enact-law on the locked row (tx is its transaction): who may enact, whether
// the decree is ready for it, and then the law, on a make its resource, and the log line.
// A refusal comes back as an *httpError.
func pdEnactInTx(
	ctx context.Context,
	tx *PlanDeps,
	locked *dbgen.Plan,
	resData *ResolutionData,
	playerID int64,
	demand pdDemand,
	resourceName string,
	marginalia []string,
) error {
	// Writing the law + resource is the preparer's terminal make/mar resolution step, so a
	// Make Demands perform_steps winner may drive it in their stead (locking the preparer
	// out). The resource recipient is governed separately by keep_assets (demand.recipient),
	// so relaxing the gate does not reroute the spoils.
	if !actsFor(locked, demand.standIn, playerID) {
		return httpErr(http.StatusForbidden, notResolutionActorMsg)
	}
	pd := resData.EnsureProposeDecree()
	if !pd.OutcomeApplied() {
		return httpErr(http.StatusConflict, "the decree has not been resolved yet")
	}
	if pd.NextAmender() != 0 {
		return httpErr(http.StatusConflict, "the council must finish amending before the law is enacted")
	}
	if !pd.AddendumPlaced {
		return httpErr(http.StatusConflict, "the signatory must place the addendum before the law is enacted")
	}
	if pd.LawID != nil {
		return httpErr(http.StatusConflict, "the law has already been enacted")
	}

	var resourceMarg string
	if pd.Outcome == makeOutcome {
		if resourceName == "" {
			return httpErr(http.StatusBadRequest, "resource_name is required to enact a made decree")
		}
		var err error
		if resourceMarg, err = requireOneMarginalia(marginalia); err != nil {
			return httpErr(http.StatusBadRequest, err.Error())
		}
	}

	if err := pdEnactLaw(ctx, tx, locked, resData, demand, resourceName, resourceMarg); err != nil {
		return fmt.Errorf("enact the law: %w", err)
	}
	return nil
}
