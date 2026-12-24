package handler

// handler/plan_exchange_courtiers.go — Exchange Courtiers plan handler.
//
// Exchange Courtiers (power, delay 5): The preparer attempts to take a peer
// from the target player. Resolution starts with a fair-trade pre-roll where
// the target names a peer in the *preparer's* retinue (the "requested" peer) to
// receive in exchange; the preparer accepts (the peers swap, no roll) or
// declines (a dice roll is created and the normal roll flow proceeds).
//
// Make options (preparer): "legal" (standard transfer), "messy" (transfer +
// target breaks one of the preparer's assets), "conspiracy" (narrative).
// Mar options (target-driven), all acting on the requested peer: "fair_trade"
// (the offered swap goes through), "forfeit" (the target takes the requested
// peer), "riposte" (same, but the preparer may break it first).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

func init() {
	RegisterPlan(model.PlanExchangeCourtiers, ecHandler{})
}

type ecHandler struct{}

func (ecHandler) Metadata() PlanMetadata {
	return PlanMetadata{Category: model.CategoryPower, Delay: 5}
}

// PreparedDescriptor names the targeted peer in the plan.prepared log — the
// generic line drops which courtier the preparer is angling for.
func (ecHandler) PreparedDescriptor(
	ctx context.Context,
	q *dbgen.Queries,
	plan dbgen.Plan,
	_ *ResolutionData,
) (string, bool) {
	if plan.TargetAssetID == nil {
		return "", false
	}
	return fmt.Sprintf("prepared Exchange Courtiers, angling for the peer %s%s",
		assetDisplayName(ctx, q, *plan.TargetAssetID), notesSuffix(plan)), true
}

func (ecHandler) ValidatePreparation(ctx context.Context, v *ValidationContext) (*int16, string) {
	// The preparer's character can't angle for their own peer, so the prep form never offers
	// them, and neither does ReAimOptions. Judged from the preparer's seat (v.Player), so a
	// Make Demands winner re-aiming the plan can't pick the preparer either (owner,
	// 2026-12-19, design principle 9 "Who a step may be aimed at"), while naming themselves
	// stays open, as it is to the preparer for anyone else.
	if v.Player != nil && v.TargetPlayerID != nil && *v.TargetPlayerID == v.Player.ID {
		return nil, "exchange_courtiers must be aimed at another player's peer, not the preparer's own"
	}
	errMsg := validateExchangeCourtiersPlan(ctx, v.Q, v.Game.ID, v.TargetPlayerID, v.TargetAssetID)
	return nil, errMsg // fixed delay; target row computed from Metadata().Delay
}

func (ecHandler) ComputeDifficulty(
	ctx context.Context,
	q *dbgen.Queries,
	plan *dbgen.Plan,
	_ *ResolutionData,
) (int16, error) {
	if plan.TargetPlayerID == nil {
		return 0, errors.New("exchange courtiers plan has no target player")
	}
	targetRank, err := playerRankInCategory(ctx, q, plan.GameID, *plan.TargetPlayerID, model.CategoryPower)
	if err != nil {
		return 0, fmt.Errorf("could not determine target player ranking: %w", err)
	}
	return gamepkg.ExchangeCourtiersDifficulty(targetRank), nil
}

// OnResolve returns nil: Exchange Courtiers starts with the fair-trade step,
// not an immediate dice roll. The fair-trade endpoint (an ExtraRoute) handles
// the optional dice roll after the preparer declines.
//
// The one thing it does do is check the plan is still aimed at something real.
// The peer was named five rows ago; if it has since been destroyed or changed
// hands, the plan pauses for its preparer to re-aim (see plan_reaim.go) instead
// of opening a fair-trade step over a peer that is not there to trade.
func (ecHandler) OnResolve(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan) (*dbgen.DiceRoll, error) {
	_, err := reaimHoldAtResolve(ctx, deps, plan, ecHandler{})
	return nil, err
}

// ── Re-aim (TargetReAimer) ───────────────────────────────────────────────────

// StaleAim: the plan is aimed at one peer, held by one player — the player whose
// power status sets the difficulty. It stands only while that peer is alive AND
// still that player's. A peer who has moved to a third player is no longer "the
// target player's courtier", so the difficulty and the whole fair-trade premise
// (the target names a peer to swap for their own) would be about the wrong person.
// A peer who has moved to the PREPARER is the same case: there is nothing left to
// take.
func (ecHandler) StaleAim(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (AimLoss, error) {
	if plan.TargetAssetID == nil || plan.TargetPlayerID == nil {
		return AimLoss{}, nil // nothing recorded, nothing to have gone stale
	}
	asset, err := q.GetAssetByID(ctx, *plan.TargetAssetID)
	if err != nil {
		if !isNoRows(err) {
			return AimLoss{}, err
		}
		const gone = "The peer this was aimed at no longer exists."
		return AimLoss{Plain: gone, Log: gone}, nil
	}
	switch {
	case asset.IsDestroyed:
		return AimLoss{
			Plain: fmt.Sprintf("The peer %s has been destroyed.", asset.Name),
			Log:   fmt.Sprintf("The peer %s has been destroyed.", assetMark(asset.ID, asset.Name)),
		}, nil
	case asset.OwnerID != *plan.TargetPlayerID:
		return AimLoss{
			Plain: fmt.Sprintf("The peer %s no longer belongs to %s — they are with %s now.",
				asset.Name, playerPlainName(ctx, q, *plan.TargetPlayerID), playerPlainName(ctx, q, asset.OwnerID)),
			Log: fmt.Sprintf("The peer %s no longer belongs to %s — they are with %s now.",
				assetMark(asset.ID, asset.Name), playerDisplayName(ctx, q, *plan.TargetPlayerID),
				playerDisplayName(ctx, q, asset.OwnerID)),
		}, nil
	}
	return AimLoss{}, nil
}

// ReAimOptions: any living peer of any player but the preparer. This is exactly
// what validateExchangeCourtiersPlan accepts at preparation (an owner, a peer, an
// owner with peers) restricted to assets that still exist; keep the two in step.
// Taking a peer from yourself is meaningless, hence "but the preparer".
func (ecHandler) ReAimOptions(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) ([]ReAimOption, error) {
	players, err := q.GetPlayersByGame(ctx, plan.GameID)
	if err != nil {
		return nil, err
	}
	var out []ReAimOption
	for _, p := range players {
		if p.ID == plan.PreparerID {
			continue
		}
		owned, err := q.ListAssetsByOwner(ctx, p.ID) // live assets only
		if err != nil {
			return nil, err
		}
		for _, a := range owned {
			if a.GameID != plan.GameID || a.AssetType != model.AssetPeer {
				continue
			}
			out = append(out, ReAimOption{TargetPlayerID: new(p.ID), TargetAssetID: new(a.ID)})
		}
	}
	return out, nil
}

func (ecHandler) DescribeAim(ctx context.Context, q *dbgen.Queries, _ *dbgen.Plan, opt ReAimOption) string {
	if opt.TargetAssetID == nil || opt.TargetPlayerID == nil {
		return "at a new peer"
	}
	return fmt.Sprintf("at %s's peer %s",
		playerDisplayName(ctx, q, *opt.TargetPlayerID), assetDisplayName(ctx, q, *opt.TargetAssetID))
}

func (ecHandler) ApplyChoice(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	resData *ResolutionData,
	choices []string,
	result string,
) error {
	if result == makeOutcome {
		return applyExchangeCourtiersMake(ctx, deps, plan, choices, resData)
	}
	return applyExchangeCourtiersMar(ctx, deps, plan, choices, resData)
}

// AutoCompleteAfterChoice resolves Exchange Courtiers without a manual Complete
// click once its resolution cursor reaches ECPhaseDone — the ending view holds
// no decision, and the asset transfers already emitted their own log entries.
// Every terminal path lands on ECPhaseDone (a bare make/mar choice, or the
// messy-break / riposte-break sub-step that follows), so this covers them all;
// the messy and riposte choices park on their own phases until the sub-step is
// done, so they don't auto-complete early.
func (ecHandler) AutoCompleteAfterChoice(_ *dbgen.Plan, resData *ResolutionData) bool {
	return resData.ExchangeCourtiers.CurrentPhase() == gamepkg.ECPhaseDone
}

func (ecHandler) CanComplete(_ *dbgen.Plan, resData *ResolutionData) error {
	ec := resData.ExchangeCourtiers
	if ec == nil {
		return nil
	}
	if ec.MessyBreakRequired && !ec.MessyBreakDone {
		return errors.New("target player must first break a marginalia (POST /plans/{planId}/messy-break)")
	}
	if ec.RiposteAllowed && !ec.RiposteBreakResolved {
		return errors.New(
			"preparer must first break or surrender the requested peer (POST /plans/{planId}/riposte-break)",
		)
	}
	return nil
}

func (ecHandler) ExtraRoutes(deps *PlanDeps) map[string]http.HandlerFunc {
	return map[string]http.HandlerFunc{
		"fair-trade":    fairTradeHandler(deps),
		"messy-break":   messyBreakHandler(deps),
		"riposte-break": ecRiposteBreakHandler(deps),
	}
}

// ecMakeLevels / ecMarLevels map each option to its rules "level" — the number
// printed on the rules card. The chosen option's level may not exceed the
// player's margin (result−difficulty for make; difficulty−result for mar). Make
// starts at 0 (Messy is forced even on a bare make); mar starts at 1 (a mar
// always falls short by ≥1).
var (
	ecMakeLevels = map[string]int16{"messy": 0, "legal": 1, "conspiracy": 2}
	ecMarLevels  = map[string]int16{"fair_trade": 1, "riposte": 2, "forfeit": 3}
)

// ValidateChoices enforces the EC rule: choose exactly one option, and its level
// may not exceed the margin between the result and the difficulty.
func (ecHandler) ValidateChoices(result string, rollResult, difficulty int16, choices []string) error {
	if len(choices) != 1 {
		return errors.New("choose exactly one option")
	}
	levels, margin := ecMakeLevels, rollResult-difficulty
	if result == marOutcome {
		levels, margin = ecMarLevels, difficulty-rollResult
	}
	level, ok := levels[choices[0]]
	if !ok {
		return fmt.Errorf("unknown option %q", choices[0])
	}
	if level > margin {
		return fmt.Errorf("option %q is beyond the roll's margin of %d — pick a lower option", choices[0], margin)
	}
	return nil
}

// ecLog emits an Exchange Courtiers action-log entry anchored to the plan row.
func ecLog(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, severity int32, body string) {
	EmitSystemPost(ctx, deps.Q, deps.Manager, plan.GameID, "plan.exchange_courtiers",
		severity, body, plan.RowNumber, &plan.ID, nil,
		map[string]any{"plan_id": plan.ID})
}

// ── The peers ─────────────────────────────────────────────────────────────────

// ecLockPeers locks the listed assets, in id order (LockAssetsByIDs), and returns them by
// id as they stand under the lock, so what a move checks is what it moves. An id with no
// row is absent from the map. Call it inside the plan's lock (the order is plan, assets,
// marginalia).
func ecLockPeers(ctx context.Context, q *dbgen.Queries, ids ...int64) (map[int64]dbgen.Asset, error) {
	rows, err := q.LockAssetsByIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("lock the peers: %w", err)
	}
	peers := make(map[int64]dbgen.Asset, len(rows))
	for _, a := range rows {
		peers[a.ID] = a
	}
	return peers, nil
}

// ecTakeLockedPeer is takeAssetEffect for a peer this transaction holds the lock on
// (ecLockPeers): it returns the row as transferred.
func ecTakeLockedPeer(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, peer dbgen.Asset, newOwnerID int64,
) (dbgen.Asset, error) {
	updated, moved, err := takeLockedAssetWrites(ctx, q, peer, newOwnerID)
	if err != nil {
		return dbgen.Asset{}, err
	}
	if moved {
		announceTake(ctx, manager, updated.GameID, updated.ID, updated, peer.OwnerID, newOwnerID)
	}
	return updated, nil
}

// ecKeepsLine words a take by the peer's own owner (a Make Demands keep_assets winner
// who is the plan's target): nothing moved, so it says they keep it, as the duel does
// (pduelClaimLine).
func ecKeepsLine(ctx context.Context, deps *PlanDeps, ownerID int64, peer dbgen.Asset) string {
	return fmt.Sprintf("%s keeps their own peer %s.",
		playerDisplayName(ctx, deps.Q, ownerID), assetMark(peer.ID, peer.Name))
}

// ── Make ──────────────────────────────────────────────────────────────────────

// applyExchangeCourtiersMake transfers the targeted peer to the preparer and
// applies the chosen make options:
//   - "messy"      → the target must break one of the preparer's assets later.
//   - "legal"      → everything went to plan (log only).
//   - "conspiracy" → the peer was in on it (narrative; log only).
func applyExchangeCourtiersMake(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	choices []string,
	resData *ResolutionData,
) error {
	if plan.TargetAssetID == nil || plan.TargetPlayerID == nil {
		return nil // nothing to do
	}

	// Only transfer if not already done via fair trade accept.
	ec := resData.ExchangeCourtiers
	if ec == nil || ec.FairTradeAccepted == nil || !*ec.FairTradeAccepted {
		// Incoming side may be redirected by a resolved Make Demands
		// (keep_assets). Preparer's outgoing asset (handled via messy/
		// fair trade paths) is not redirected.
		recipient, err := AssetRecipientForPlan(ctx, deps.Q, plan)
		if err != nil {
			return err
		}
		peers, err := ecLockPeers(ctx, deps.Q, *plan.TargetAssetID)
		if err != nil {
			return err
		}
		taken := peers[*plan.TargetAssetID]
		ta, err := ecTakeLockedPeer(ctx, deps.Q, deps.Manager, taken, recipient)
		if err != nil {
			return err
		}
		line := fmt.Sprintf("%s took the peer %s from %s.",
			playerDisplayName(ctx, deps.Q, recipient), assetMark(ta.ID, ta.Name),
			playerDisplayName(ctx, deps.Q, *plan.TargetPlayerID))
		if recipient == taken.OwnerID {
			line = ecKeepsLine(ctx, deps, recipient, ta)
		}
		ecLog(ctx, deps, plan, model.SeverityImportant, line)
	}

	// "Messy" requires the target to break a marginalia on one of the preparer's
	// assets before completion; otherwise the made resolution is done.
	ec = resData.EnsureExchangeCourtiers()
	if slices.Contains(choices, "messy") {
		ec.MessyBreakRequired = true
		ec.Phase = gamepkg.ECPhaseMessyBreak
		ecLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
			"It got messy — %s may break one of %s's assets.",
			playerDisplayName(ctx, deps.Q, *plan.TargetPlayerID),
			playerDisplayName(ctx, deps.Q, plan.PreparerID)))
	} else {
		ec.Phase = gamepkg.ECPhaseDone
	}
	if slices.Contains(choices, "conspiracy") {
		ecLog(ctx, deps, plan, model.SeverityDefault,
			"The peer was in on it all along.")
	}

	return nil
}

// ── Mar (target-driven) ─────────────────────────────────────────────────────

// applyExchangeCourtiersMar records the target player's single mar choice. All
// three act on the requested peer (FairTradeAssetID), which the target named in
// the pre-roll trade:
//   - "fair_trade" → the offered swap goes through: targeted peer → preparer,
//     requested peer → target (inline).
//   - "forfeit"    → the target takes the requested peer (inline); no swap.
//   - "riposte"    → the preparer may break the requested peer first, then it
//     passes to the target (deferred to the riposte-break route).
func applyExchangeCourtiersMar(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	choices []string,
	resData *ResolutionData,
) error {
	ec := resData.EnsureExchangeCourtiers()
	for _, c := range choices {
		switch c {
		case "fair_trade":
			if plan.TargetAssetID == nil || plan.TargetPlayerID == nil {
				continue
			}
			recipient, err := AssetRecipientForPlan(ctx, deps.Q, plan)
			if err != nil {
				return err
			}
			// Both legs' peers are locked together, in id order, before either moves.
			ids := []int64{*plan.TargetAssetID}
			if ec.FairTradeAssetID != nil {
				ids = append(ids, *ec.FairTradeAssetID)
			}
			peers, err := ecLockPeers(ctx, deps.Q, ids...)
			if err != nil {
				return err
			}
			taken := peers[*plan.TargetAssetID]
			ta, err := ecTakeLockedPeer(ctx, deps.Q, deps.Manager, taken, recipient)
			if err != nil {
				return err
			}
			line := fmt.Sprintf("A fair trade: %s passed to %s after all.",
				assetMark(ta.ID, ta.Name), playerDisplayName(ctx, deps.Q, recipient))
			if recipient == taken.OwnerID {
				line = "A fair trade: " + ecKeepsLine(ctx, deps, recipient, ta)
			}
			ecLog(ctx, deps, plan, model.SeverityImportant, line)
			// Second leg: the peer the target named from the preparer's retinue
			// passes back to them, completing the swap they offered pre-roll. If
			// no offer was made (the preparer skipped straight to the roll), only
			// the targeted peer changes hands.
			if ec.FairTradeAssetID != nil {
				oa, err := ecTakeLockedPeer(
					ctx, deps.Q, deps.Manager, peers[*ec.FairTradeAssetID], *plan.TargetPlayerID)
				if err != nil {
					return err
				}
				ecLog(ctx, deps, plan, model.SeverityImportant,
					fmt.Sprintf("%s received %s in exchange.",
						playerDisplayName(ctx, deps.Q, *plan.TargetPlayerID), assetMark(oa.ID, oa.Name)))
			}
		case "forfeit":
			// The target takes the requested peer outright; no swap.
			if ec.FairTradeAssetID != nil {
				if err := ecGivePeerToTarget(ctx, deps, plan, *ec.FairTradeAssetID); err != nil {
					return err
				}
			}
		case "riposte":
			// The preparer gets first crack at the requested peer before it
			// passes to the target — deferred to the riposte-break route. Nothing
			// moves yet, so without a line of its own the table would see nothing
			// until the preparer acts (forfeit and fair trade log their transfers).
			ec.RiposteAllowed = true
			ecLog(ctx, deps, plan, model.SeverityDefault, ecRiposteChoiceLine(ctx, deps, plan, ec))
		}
	}
	// Advance the cursor: a riposte still owes the preparer's break/surrender
	// step (which performs the transfer); fair_trade and forfeit both resolve
	// inline, so they're done. This is what lets the WaitingOnBar stop blocking
	// on the target without a separate "mar choices submitted" marker.
	if ec.RiposteAllowed {
		ec.Phase = gamepkg.ECPhaseRiposte
	} else {
		ec.Phase = gamepkg.ECPhaseDone
	}
	return nil
}

// ecRiposteChoiceLine announces the target's riposte: who chose it, which peer
// they have asked for, and who may break it first. Wording follows the line that
// announces a messy make ("It got messy — X may break one of Y's assets.").
//
// It says who may break the peer only when a break is possible. The riposte-break
// route refuses to tear a peer's last intact marginalia (the peer has to survive
// to be surrendered), so with one note or none the line says it can only be
// surrendered, rather than offering what the server will refuse. And a Make
// Demands perform-steps winner decides in the preparer's place, so the line names
// them, in the shared "at bob's demand" wording (demand_log.go).
func ecRiposteChoiceLine(
	ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, ec *gamepkg.ExchangeCourtiersResolutionData,
) string {
	target := "the target"
	if plan.TargetPlayerID != nil {
		target = playerDisplayName(ctx, deps.Q, *plan.TargetPlayerID)
	}
	peer := "the requested peer"
	canBreak := false
	if ec.FairTradeAssetID != nil {
		peer += " " + assetDisplayName(ctx, deps.Q, *ec.FairTradeAssetID)
		if intact, err := deps.Q.CountIntactMarginalia(ctx, *ec.FairTradeAssetID); err == nil {
			canBreak = intact >= 2
		}
	}
	if !canBreak {
		return fmt.Sprintf("%s chose a riposte — %s can't be broken first, so it can only be surrendered intact.",
			target, peer)
	}
	if winner := performStepsWinnerShown(ctx, deps.Q, plan); winner != 0 && winner != plan.PreparerID {
		return fmt.Sprintf("%s chose a riposte — %s%s may break %s before %s takes it.",
			target, demandClause(ctx, deps.Q, winner), playerDisplayName(ctx, deps.Q, plan.PreparerID),
			peer, target)
	}
	return fmt.Sprintf("%s chose a riposte — %s may break %s before %s takes it.",
		target, playerDisplayName(ctx, deps.Q, plan.PreparerID), peer, target)
}

// ecGivePeerToTarget transfers a peer from the preparer to the target player,
// broadcasting the change and logging it. Used by the mar forfeit and riposte
// paths, where the target takes the peer they requested in the pre-roll trade.
func ecGivePeerToTarget(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, assetID int64) error {
	if plan.TargetPlayerID == nil {
		return nil
	}
	peer, err := lockAsset(ctx, deps.Q, assetID, "asset not found")
	if err != nil {
		return err
	}
	a, err := ecTakeLockedPeer(ctx, deps.Q, deps.Manager, peer, *plan.TargetPlayerID)
	if err != nil {
		return err
	}
	ecLog(ctx, deps, plan, model.SeverityImportant,
		fmt.Sprintf("%s took the requested peer %s from %s.",
			playerDisplayName(ctx, deps.Q, *plan.TargetPlayerID), assetMark(a.ID, a.Name),
			playerDisplayName(ctx, deps.Q, plan.PreparerID)))
	return nil
}

// ── FairTrade extra route ─────────────────────────────────────────────────────

// Exchange Courtiers' moves each run under the plan's row lock (updatePlanLocked and its
// relatives): they check again on the locked row, write, log and announce through the
// transaction, and the announcements go out after the commit. Peers are locked after the
// plan row, in id order (ecLockPeers).

// The refusals a player meets when two moves cross.
var (
	// errTradeAnswered: the preparer has declined, so the offer can no longer be made,
	// changed or accepted; the dice decide.
	errTradeAnswered = httpErr(http.StatusConflict, "the dice have already been cast")
	// errOfferChanged: the page answered an offer that has since been replaced.
	errOfferChanged = httpErr(http.StatusConflict, "the fair trade offer has changed")
	// errTradePeerGone: a peer named in the trade is no longer where the trade found it.
	errTradePeerGone = httpErr(http.StatusConflict, "a peer in this trade has moved or been destroyed")
)

// ecCheckOfferSeen refuses an answer to an offer that is not the one standing: the page
// sends the offer it showed. A page that sends none (an old tab) is not checked.
func ecCheckOfferSeen(ec *ExchangeCourtiersResolutionData, seen *int64) error {
	if seen == nil || (ec != nil && ec.FairTradeAssetID != nil && *ec.FairTradeAssetID == *seen) {
		return nil
	}
	return errOfferChanged
}

// fairTradeHandler handles POST /api/plans/:planId/fair-trade.
//
// Exchange Courtiers only. Three sub-actions via the body:
//
//	{"action": "offer",   "offered_asset_id": 123} — target names a peer in the
//	                                                  preparer's retinue to receive
//	{"action": "accept",  "offered_asset_id": 123} — preparer accepts; peers swapped
//	{"action": "decline", "offered_asset_id": 123} — preparer declines; dice roll created
//
// Per the rules the target "indicates a peer in your [the preparer's] retinue
// that would serve as a fair trade"; accepting swaps it for the targeted peer. On
// accept and decline offered_asset_id is the offer the page showed, refused if the
// target has changed it since (ecCheckOfferSeen): a mar can cost that peer.
func fairTradeHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanExchangeCourtiers {
			respondErr(w, http.StatusBadRequest, "fair trade is only for Exchange Courtiers")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			Action         string `json:"action"`
			OfferedAssetID *int64 `json:"offered_asset_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		ctx := r.Context()
		switch body.Action {
		case "offer":
			offerFairTrade(ctx, w, r, deps, plan, player, body.OfferedAssetID)
		case "accept":
			acceptFairTrade(ctx, w, r, deps, plan, player, body.OfferedAssetID)
		case "decline":
			declineFairTrade(ctx, w, r, deps, plan, player, body.OfferedAssetID)
		default:
			respondErr(w, http.StatusBadRequest, "action must be 'offer', 'accept', or 'decline'")
		}
	}
}

func offerFairTrade(
	ctx context.Context, w http.ResponseWriter, r *http.Request, deps *PlanDeps,
	plan *dbgen.Plan, player *dbgen.Player, offeredAssetID *int64,
) {
	if plan.TargetPlayerID == nil || player.ID != *plan.TargetPlayerID {
		respondErr(w, http.StatusForbidden, "only the target player can offer a fair trade")
		return
	}
	if offeredAssetID == nil {
		respondErr(w, http.StatusBadRequest, "offered_asset_id is required")
		return
	}
	err := updatePlanLocked(ctx, deps, plan.ID,
		func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) error {
			if locked.TargetPlayerID == nil || player.ID != *locked.TargetPlayerID {
				return httpErr(http.StatusForbidden, "only the target player can offer a fair trade")
			}
			// The offer is made before the preparer answers: once they have declined, the peer
			// named is the one the dice are for.
			if data.ExchangeCourtiers.CurrentPhase() != gamepkg.ECPhaseFairTrade {
				return errTradeAnswered
			}
			asset, err := tx.Q.GetAssetByID(ctx, *offeredAssetID)
			if err != nil {
				return lookupErr(ctx, err, http.StatusNotFound, "offered asset not found")
			}
			// The rules have the target indicate a peer in the *preparer's* retinue to
			// receive in exchange for the targeted peer — not one of their own.
			if asset.OwnerID != locked.PreparerID {
				return httpErr(http.StatusForbidden, "the fair trade must name one of the preparer's peers")
			}
			if asset.AssetType != model.AssetPeer {
				return httpErr(http.StatusBadRequest, "fair trade offer must be a peer asset")
			}
			ec := data.EnsureExchangeCourtiers()
			// The same offer again (a second tap, a retry) has already been said to the table.
			if ec.FairTradeAssetID != nil && *ec.FairTradeAssetID == *offeredAssetID {
				return nil
			}
			ec.FairTradeAssetID = offeredAssetID
			// The pre-roll trade is spoken aloud at the table; it also names the peer the
			// target claims if the roll mars, so everyone should see which one it is.
			ecLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
				"%s proposed a fair trade: %s's %s in exchange.",
				playerDisplayName(ctx, tx.Q, player.ID), playerDisplayName(ctx, tx.Q, locked.PreparerID),
				assetMark(asset.ID, asset.Name)))
			// Nudge the other clients (the preparer, who now owes accept/decline) to
			// refetch — only the offering target gets this HTTP response.
			broadcastEvent(ctx, tx.Manager, locked.GameID, model.EventPlanChoiceApplied, model.PlanChoiceAppliedPayload{
				PlanID: locked.ID,
			})
			return nil
		})
	if err != nil {
		respondHTTPErr(w, r, err)
		return
	}
	respond(w, http.StatusOK, map[string]any{
		"plan_id":          plan.ID,
		"offered_asset_id": offeredAssetID,
	})
}

// acceptFairTrade swaps the two peers and ends the plan as a make, with no roll: the swap,
// the lines and the close are one transaction.
func acceptFairTrade(
	ctx context.Context, w http.ResponseWriter, r *http.Request, deps *PlanDeps,
	plan *dbgen.Plan, player *dbgen.Player, offeredAssetID *int64,
) {
	if player.ID != plan.PreparerID {
		respondErr(w, http.StatusForbidden, "only the preparer can accept or decline")
		return
	}
	game, err := deps.Q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		respondInternalErr(w, r, "could not load game", err)
		return
	}
	// The plan ends here with no roll and nothing chosen, so this move names its outcome.
	_, err = lockAndUpdatePlan(ctx, deps, plan.ID, closeRule{outcome: makeOutcome},
		func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) error {
			if player.ID != locked.PreparerID {
				return httpErr(http.StatusForbidden, "only the preparer can accept or decline")
			}
			ec := data.ExchangeCourtiers
			if ec.CurrentPhase() != gamepkg.ECPhaseFairTrade {
				return errTradeAnswered
			}
			if ec == nil || ec.FairTradeAssetID == nil {
				return httpErr(http.StatusConflict, "no fair trade offer has been made yet")
			}
			if err := ecCheckOfferSeen(ec, offeredAssetID); err != nil {
				return err
			}
			if locked.TargetAssetID == nil || locked.TargetPlayerID == nil {
				return httpErr(http.StatusConflict, "plan is missing target asset or player")
			}
			peers, err := ecLockPeers(ctx, tx.Q, *locked.TargetAssetID, *ec.FairTradeAssetID)
			if err != nil {
				return err
			}
			// Declining still goes on to the dice, so a trade whose peers have gone is
			// refused here rather than half made.
			taken, offered := peers[*locked.TargetAssetID], peers[*ec.FairTradeAssetID]
			if taken.OwnerID != *locked.TargetPlayerID || taken.IsDestroyed ||
				offered.OwnerID != locked.PreparerID || offered.IsDestroyed {
				return errTradePeerGone
			}

			// The targeted peer goes to the preparer (or a Make Demands keep-assets winner);
			// each new owner learns the secrets of the peer they receive.
			recipient, err := AssetRecipientForPlan(ctx, tx.Q, locked)
			if err != nil {
				return fmt.Errorf("could not resolve asset recipient: %w", err)
			}
			ta, err := ecTakeLockedPeer(ctx, tx.Q, tx.Manager, taken, recipient)
			if err != nil {
				return fmt.Errorf("could not transfer targeted asset: %w", err)
			}
			oa, err := ecTakeLockedPeer(ctx, tx.Q, tx.Manager, offered, *locked.TargetPlayerID)
			if err != nil {
				return fmt.Errorf("could not transfer offered asset: %w", err)
			}

			accepted := true
			ec.FairTradeAccepted = &accepted
			ec.Phase = gamepkg.ECPhaseDone // fair trade accepted → resolution complete

			// Log the decision, then both legs of the swap; the resolution line only
			// records the outcome, not which peers changed hands.
			ecLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
				"%s accepted the fair trade — the exchange goes ahead without a roll.",
				playerDisplayName(ctx, tx.Q, player.ID)))
			// A keeper who is the target stays put: that leg is the plan's own line, not an
			// asset.taken post, which would wear the crossed swords for no taking.
			if recipient == taken.OwnerID {
				ecLog(ctx, tx, locked, model.SeverityDefault, ecKeepsLine(ctx, tx, recipient, ta))
			} else {
				EmitAssetTaken(ctx, tx.Q, tx.Manager, locked.GameID, ta, *locked.TargetPlayerID, recipient,
					taken.IsMainCharacter && !ta.IsMainCharacter, logRow(game))
			}
			EmitAssetTaken(ctx, tx.Q, tx.Manager, locked.GameID, oa, locked.PreparerID, *locked.TargetPlayerID,
				offered.IsMainCharacter, logRow(game))
			return nil
		})
	if err != nil {
		respondHTTPErr(w, r, err)
		return
	}
	respond(w, http.StatusOK, map[string]any{
		"plan_id": plan.ID,
		"result":  "make",
		"note":    "fair trade accepted; assets exchanged",
	})
}

func declineFairTrade(
	ctx context.Context, w http.ResponseWriter, r *http.Request, deps *PlanDeps,
	plan *dbgen.Plan, player *dbgen.Player, offeredAssetID *int64,
) {
	if player.ID != plan.PreparerID {
		respondErr(w, http.StatusForbidden, "only the preparer can accept or decline")
		return
	}
	// The decision, the line, the difficulty and the roll with its dice and participants
	// are one transaction (castPlanRoll): a failure leaves the offer open, and the retry
	// declines it, with the line posted once.
	roll, err := castPlanRoll(ctx, deps, plan.ID,
		func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) (*dbgen.DiceRoll, error) {
			ec := data.EnsureExchangeCourtiers()
			if err := ecCheckOfferSeen(ec, offeredAssetID); err != nil {
				return nil, err
			}
			// The target must name a peer before the roll (the rules' pre-roll step), so
			// forfeit/riposte have a peer to take. The only exception is a preparer with
			// no peers to request — then the roll proceeds with nothing to surrender.
			if ec.FairTradeAssetID == nil {
				peers, err := tx.Q.CountPeerAssets(ctx, dbgen.CountPeerAssetsParams{
					GameID: locked.GameID, OwnerID: locked.PreparerID,
				})
				if err != nil {
					return nil, fmt.Errorf("could not count preparer peers: %w", err)
				}
				if peers > 0 {
					return nil, httpErr(http.StatusConflict,
						"the target must propose a fair trade before you can roll")
				}
			}
			declined := false
			ec.FairTradeAccepted = &declined
			ec.Phase = gamepkg.ECPhaseRoll // declined → dice roll + post-roll choice
			ecLog(ctx, tx, locked, model.SeverityDefault, fmt.Sprintf(
				"%s declined the fair trade — it comes down to the dice.",
				playerDisplayName(ctx, tx.Q, player.ID)))
			difficulty, err := ecHandler{}.ComputeDifficulty(ctx, tx.Q, locked, data)
			if err != nil {
				return nil, fmt.Errorf("could not compute difficulty: %w", err)
			}
			g, err := tx.Q.GetGameByID(ctx, locked.GameID)
			if err != nil {
				return nil, fmt.Errorf("could not load game: %w", err)
			}
			roll, err := createPlanRoll(ctx, tx.Q, tx.Manager, &g, locked, difficulty, player.ID)
			if err != nil {
				return nil, fmt.Errorf("could not create dice roll: %w", err)
			}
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

// ── MessyBreak extra route ────────────────────────────────────────────────────

// messyBreakHandler handles POST /api/plans/:planId/messy-break.
//
// Exchange Courtiers only. After a make result with the "messy" option, the
// target player must tear one marginalia from one of the preparer's assets. It is
// the last step of a made roll, so the plan closes with it.
//
// Request body: {"marginalia_id": 123}
func messyBreakHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if plan.PlanType != model.PlanExchangeCourtiers {
			respondErr(w, http.StatusBadRequest, "messy break is only for Exchange Courtiers")
			return
		}
		if plan.Status != model.PlanResolving {
			respondErr(w, http.StatusConflict, "plan is not in resolving status")
			return
		}

		var body struct {
			MarginaliaID int64 `json:"marginalia_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.MarginaliaID == 0 {
			respondErr(w, http.StatusBadRequest, "marginalia_id is required")
			return
		}

		ctx := r.Context()
		var assetID int64
		closed, err := updatePlanLockedClosing(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) error {
				var err error
				assetID, err = ecMessyBreakInTx(ctx, tx, locked, data, player.ID, body.MarginaliaID)
				return err
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// The resolved and row-state events went out with the close; only nudge a plain
		// refetch in the (unexpected) case the plan is still open.
		if closed == nil {
			broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventPlanChoiceApplied, model.PlanChoiceAppliedPayload{
				PlanID: plan.ID,
			})
		}
		respond(w, http.StatusOK, map[string]any{
			"plan_id":       plan.ID,
			"marginalia_id": body.MarginaliaID,
			"asset_id":      assetID,
			"resolved":      closed != nil,
		})
	}
}

// ecMessyBreakInTx is the messy break on the locked plan: the checks, the tear and its
// lines. The note's asset is locked and the note read again under it, so what is checked is
// what is torn. It returns the asset broken.
func ecMessyBreakInTx(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData, playerID, marginaliaID int64,
) (int64, error) {
	if locked.TargetPlayerID == nil || playerID != *locked.TargetPlayerID {
		return 0, httpErr(http.StatusForbidden, "only the target player can perform the messy break")
	}
	ec := data.EnsureExchangeCourtiers()
	if !ec.MessyBreakRequired {
		return 0, httpErr(http.StatusConflict, "no messy break is required for this plan")
	}
	if ec.MessyBreakDone {
		return 0, httpErr(http.StatusConflict, "messy break has already been completed")
	}

	// The note's asset is locked first (plan, assets, marginalia), by the query that finds
	// it, and the note is read under that lock.
	asset, err := tx.Q.LockAssetOfMarginalia(ctx, marginaliaID)
	if err != nil {
		return 0, lookupErr(ctx, err, http.StatusNotFound, "marginalia not found")
	}
	m, err := tx.Q.GetMarginaliaByID(ctx, marginaliaID)
	if err != nil {
		return 0, lookupErr(ctx, err, http.StatusNotFound, "marginalia not found")
	}
	if m.IsTorn {
		return 0, httpErr(http.StatusConflict, "marginalia is already torn")
	}
	if asset.GameID != locked.GameID {
		return 0, httpErr(http.StatusBadRequest, "marginalia does not belong to this game")
	}
	if asset.OwnerID != locked.PreparerID {
		return 0, httpErr(http.StatusForbidden, "messy break must target one of the preparer's assets")
	}

	by := ownBreak(playerID)
	destroyed, err := breakLockedAssetWrites(ctx, tx.Q, &asset, &m, by)
	if err != nil {
		return 0, fmt.Errorf("could not break asset: %w", err)
	}
	ec.MessyBreakDone = true
	ec.Phase = gamepkg.ECPhaseDone // last target-side step on a made roll
	announceBreak(ctx, tx.Q, tx.Manager, &asset, &m, by, destroyed)
	// The break emits the asset.destroyed event but not the actor line, which is the
	// plan's to write (it was missing, leaving a lone, actorless "X destroyed.").
	ecLog(ctx, tx, locked, breakSeverity(asset.OwnerID, playerID),
		fmt.Sprintf("%s %s %s's %s in the mess.%s",
			playerDisplayName(ctx, tx.Q, playerID), breakVerb(destroyed),
			playerDisplayName(ctx, tx.Q, asset.OwnerID), assetMark(asset.ID, asset.Name),
			brokenAssetDetail(ctx, tx.Q, asset.OwnerID, &m, destroyed)))
	return asset.ID, nil
}

// ── Riposte Break ─────────────────────────────────────────────────────────────

// ecRiposteBreakHandler handles POST /api/plans/:planId/riposte-break.
//
// On a riposte the preparer acts on the requested peer (the one the target named
// in the pre-roll trade) before it passes to them: break a marginalia on it
// ({"marginalia_id": M}) or surrender it intact ({"action": "skip"}). Either
// way the peer then transfers to the target and the plan closes with it. Only
// available when "riposte" was chosen, and only once.
func ecRiposteBreakHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanExchangeCourtiers)
		if !ok {
			return
		}
		// The break is a decision, so the Make Demands winner of the perform option
		// takes it over; the peer is still the preparer's and still goes to the
		// target (design principle 9).
		if !requireResolutionActor(w, r.Context(), deps.Q, plan, player.ID) {
			return
		}

		var body struct {
			Action       string `json:"action"`
			MarginaliaID int64  `json:"marginalia_id"`
		}
		// An empty body (io.EOF) reads as none; half a body is refused, not read as a skip or a pick.
		if !decodeOptionalBody(w, r, &body) {
			return
		}
		ctx := r.Context()
		skip := body.Action == "skip"
		if !skip && body.MarginaliaID == 0 {
			respondErr(w, http.StatusBadRequest, "marginalia_id is required (or action 'skip')")
			return
		}

		var broken ecRiposteBroken
		closed, err := updatePlanLockedClosing(ctx, deps, plan.ID,
			func(tx *PlanDeps, locked *dbgen.Plan, data *ResolutionData) error {
				if err := resolutionActorErr(ctx, tx.Q, locked, player.ID); err != nil {
					return err
				}
				ec := data.EnsureExchangeCourtiers()
				if !ec.RiposteAllowed {
					return httpErr(http.StatusConflict, "riposte was not chosen for this plan")
				}
				if ec.RiposteBreakResolved {
					return httpErr(http.StatusConflict, "the riposte break has already been resolved")
				}
				if ec.FairTradeAssetID == nil {
					return httpErr(http.StatusConflict, "no peer was requested, so there is nothing to surrender")
				}
				requestedID := *ec.FairTradeAssetID
				ec.RiposteBreakResolved = true
				ec.Phase = gamepkg.ECPhaseDone

				if skip {
					if err := ecGivePeerToTarget(ctx, tx, locked, requestedID); err != nil {
						return fmt.Errorf("could not surrender peer: %w", err)
					}
					ecLog(ctx, tx, locked, model.SeverityDefault, ecRiposteSurrenderLine(ctx, tx, locked, requestedID))
					return nil
				}
				var err error
				broken, err = ecRiposteBreakInTx(ctx, tx, locked, player.ID, requestedID, body.MarginaliaID)
				return err
			})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		if closed == nil {
			broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventPlanChoiceApplied, model.PlanChoiceAppliedPayload{
				PlanID: plan.ID,
			})
		}
		if skip {
			respond(w, http.StatusOK, map[string]any{"plan_id": plan.ID, "skipped": true, "resolved": closed != nil})
			return
		}
		respond(w, http.StatusOK, map[string]any{
			"plan_id":       plan.ID,
			"marginalia_id": broken.marginaliaID,
			"asset_id":      broken.assetID,
			"destroyed":     broken.destroyed,
			"resolved":      closed != nil,
		})
	}
}

// ecRiposteBroken is what a riposte break did, for the route's answer.
type ecRiposteBroken struct {
	marginaliaID, assetID int64
	destroyed             bool
}

// ecRiposteBreakInTx tears a note of the requested peer and passes the peer to the target,
// on the locked plan and the locked peer.
func ecRiposteBreakInTx(
	ctx context.Context, tx *PlanDeps, locked *dbgen.Plan, playerID, requestedID, marginaliaID int64,
) (ecRiposteBroken, error) {
	var none ecRiposteBroken
	asset, err := lockAsset(ctx, tx.Q, requestedID, "asset not found")
	if err != nil {
		return none, err
	}
	m, err := tx.Q.GetMarginaliaByID(ctx, marginaliaID)
	if err != nil {
		return none, lookupErr(ctx, err, http.StatusNotFound, "marginalia not found")
	}
	if m.IsTorn {
		return none, httpErr(http.StatusConflict, "marginalia is already torn")
	}
	// The break must land on the requested peer — that is the one being
	// surrendered ("your peer, whom you may first break").
	if m.AssetID != requestedID {
		return none, httpErr(http.StatusBadRequest, "the break must be on the requested peer")
	}
	// The peer must survive the break so it can still pass to the target, so
	// refuse to tear its last intact marginalia (which would destroy it).
	// A failed count is not "enough left": it would let the break destroy the peer.
	intact, err := tx.Q.CountIntactMarginalia(ctx, asset.ID)
	if err != nil {
		return none, fmt.Errorf("could not count the peer's marginalia: %w", err)
	}
	if intact <= 1 {
		return none, httpErr(http.StatusConflict,
			"cannot break the peer's last marginalia — it must survive to be surrendered")
	}

	by, err := breakerFor(ctx, tx.Q, locked, playerID)
	if err != nil {
		return none, fmt.Errorf("who breaks: %w", err)
	}
	destroyed, err := breakLockedAssetWrites(ctx, tx.Q, &asset, &m, by)
	if err != nil {
		return none, fmt.Errorf("could not break peer: %w", err)
	}
	announceBreak(ctx, tx.Q, tx.Manager, &asset, &m, by, destroyed)
	ecLog(ctx, tx, locked, breakSeverity(asset.OwnerID, playerID),
		ecRiposteBreakLine(ctx, tx, locked, asset)+brokenAssetDetail(ctx, tx.Q, asset.OwnerID, &m, destroyed))
	if err := ecGivePeerToTarget(ctx, tx, locked, requestedID); err != nil {
		return none, fmt.Errorf("could not surrender peer: %w", err)
	}
	return ecRiposteBroken{marginaliaID: m.ID, assetID: asset.ID, destroyed: destroyed}, nil
}

// ecRiposteBreakLine words a riposte break: the preparer's character damaging their
// own peer, behind "At bob's demand, " when a Make Demands winner did it in their place.
func ecRiposteBreakLine(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, asset dbgen.Asset) string {
	return fmt.Sprintf("%s damaged their own %s before surrendering it.",
		demandActor(ctx, deps.Q, plan, plan.PreparerID), assetMark(asset.ID, asset.Name))
}

// ecRiposteSurrenderLine words a riposte surrender: the preparer's character handing
// the peer over intact, behind "At bob's demand, " when a Make Demands winner decided it.
func ecRiposteSurrenderLine(ctx context.Context, deps *PlanDeps, plan *dbgen.Plan, assetID int64) string {
	return fmt.Sprintf("%s surrendered their %s intact.",
		demandActor(ctx, deps.Q, plan, plan.PreparerID), assetDisplayName(ctx, deps.Q, assetID))
}

// ResolvingWaitees narrows a resolving Exchange Courtiers to AwaitCourtierResponse
// during its target-driven sub-steps, so the bar blocks on the target player
// (never the preparer or focus player). It reads the explicit Phase cursor; the
// preparer's steps (accept/decline, make choice, riposte break, completion) fall
// through to the generic plan_resolving case (which names the preparer).
func (ecHandler) ResolvingWaitees(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan) (model.RowState, bool) {
	if plan.TargetPlayerID == nil {
		return model.RowState{}, false
	}
	target := *plan.TargetPlayerID
	blockTarget := model.RowState{Kind: model.RowStateAwaitCourtierResponse, ActingPlayerIDs: []int64{target}}

	switch loadPlanResolutionData(plan).ExchangeCourtiers.CurrentPhase() {
	case gamepkg.ECPhaseFairTrade:
		// Target owes the opening offer until one is made; then the preparer
		// owes accept/decline (generic).
		ec := loadPlanResolutionData(plan).ExchangeCourtiers
		if ec == nil || ec.FairTradeAssetID == nil {
			// A preparer with no peers has nothing for the target to name, and
			// declineFairTrade lets them roll at once (the same count), so the
			// step is theirs, not the target's. The stand-in's perform-steps
			// reach is post-roll only, so the generic case's preparer is right.
			peers, err := q.CountPeerAssets(ctx, dbgen.CountPeerAssetsParams{
				GameID: plan.GameID, OwnerID: plan.PreparerID,
			})
			if err != nil {
				logFailure(ctx, "read failed", err, "otherwise", "the target is named")
			}
			if err == nil && peers == 0 {
				return model.RowState{}, false
			}
			return blockTarget, true
		}
		return model.RowState{}, false
	case gamepkg.ECPhaseRoll:
		// A marred roll hands the option choices to the target; block on them
		// until they submit (which advances the phase out of roll). The pre-roll
		// window and a made roll are the preparer's, so they ride the generic
		// case (planRollIsMar is false until the roll resolves as mar).
		if planRollIsMarShown(ctx, q, plan) {
			return blockTarget, true
		}
		return model.RowState{}, false
	case gamepkg.ECPhaseRiposte:
		// The preparer must break or surrender the requested peer; the row waits
		// on them (generic), not the target. A Make Demands perform-steps winner
		// takes that decision over, and the preparer is refused it, so name them.
		if winner := performStepsWinnerShown(ctx, q, plan); winner != 0 && winner != plan.PreparerID {
			return markStandIn(
				model.RowState{Kind: model.RowStatePlanResolving, ActingPlayerIDs: []int64{winner}},
				plan,
				winner,
			), true
		}
		return model.RowState{}, false
	case gamepkg.ECPhaseMessyBreak:
		// Target owes the messy break.
		return blockTarget, true
	case gamepkg.ECPhaseDone:
		// Resolution complete; the preparer completes (generic).
		return model.RowState{}, false
	}
	return model.RowState{}, false
}
