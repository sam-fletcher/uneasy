package handler

// handler/plan_make_war_payments.go — Cost-of-battle payment routes for Make
// War: /pay-battle-cost and /take-surrender-asset, plus the surrender handling
// those routes trigger. A joiner's payments are made by /join-war itself
// (plan_make_war_join.go), through mwApplyCostChoice below. Outstanding-cost queries live in
// wars_costs.go; peace negotiation lives in plan_make_war_peace.go.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── pay-battle-cost ──────────────────────────────────────────────────────────
//
// Cost of battle is paid in reverse power order, one (payer, opponent) pair
// at a time. The caller's turn is determined by asking MissingBattleCosts
// for the first outstanding pair — if its PayerID matches the caller, they
// are up next.

// mwPayBattleCostHandler handles POST /api/plans/:planId/pay-battle-cost.
//
// Body:
//
//	{
//	  "opponent_id":    int64,
//	  "choice":         "break_asset" | "leverage_two",
//	  "marginalia_id":  int64,   // break_asset only — tear one marginalia
//	  "asset_id_1":     int64,   // leverage_two only
//	  "asset_id_2":     int64    // leverage_two only
//	}
//
// Setting `surrender: true` marks the payer surrendered after the chosen
// payment is applied; each opposing non-surrendered opponent then has one
// open surrender claim, redeemable via /take-surrender-asset.
//
// While peace terms are open nobody already in the war pays, surrender included, until the
// talks end (mwRefuseWhileTermsOpen).
//
// A payment that leaves the payer with nothing is a surrender (RULINGS, Make War, owner
// 2026-12-02): a break that destroys their last live asset must carry `surrender: true`,
// and is refused with a 409 without it. The surrender is the existing one: the payer loses
// the war, and no spoils are opened, there being nothing to take. It also takes them out
// of every other war they are in (mwWithdrawEmptied, owner 2026-12-17), so nobody reaches a
// payment owning nothing: after a plan, the main-character gate replaces a lost peer before
// the next row's costs fall due.
func mwPayBattleCostHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeWar) {
			return
		}
		var body struct {
			OpponentID   int64  `json:"opponent_id"`
			Choice       string `json:"choice"`
			MarginaliaID int64  `json:"marginalia_id"`
			AssetID1     int64  `json:"asset_id_1"`
			AssetID2     int64  `json:"asset_id_2"`
			Surrender    bool   `json:"surrender"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if !gamepkg.IsValidBattleCostChoice(body.Choice) {
			respondErr(w, http.StatusBadRequest, "choice must be break_asset or leverage_two")
			return
		}

		ctx := r.Context()
		war, ok := mwLoadWar(ctx, w, deps.Q, plan)
		if !ok {
			return
		}
		if war.Status != warStatusActive {
			respondErr(w, http.StatusConflict, mwWarOverMsg)
			return
		}
		// One transaction under the war's lock (mwPayBattleCostInTx): the checks and the
		// payment are one step, so two taps of the button pay once, and "would this break
		// leave the payer with nothing?" is answered about the assets the break then takes.
		var game dbgen.Game
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			// The game's row first, ahead of the wars' and the assets' locks.
			err := holdGameOpen(ctx, tx.Q, plan.GameID, warMovesClosed)
			if err != nil {
				return err
			}
			game, err = mwPayBattleCostInTx(ctx, w, r, tx, plan, player, war, body.OpponentID,
				body.Choice, body.MarginaliaID, body.AssetID1, body.AssetID2, body.Surrender)
			return err
		})
		var refusal mwPayRefusalError
		var closed *httpError // the phase's refusal (warMovesClosed), or its failed read
		switch {
		case errors.As(err, &refusal):
			respondErr(w, http.StatusConflict, string(refusal))
			return
		case errors.As(err, &closed):
			respondErr(w, closed.Status, closed.Msg)
			return
		case errors.Is(err, errMwPayResponded):
			return
		case err != nil:
			respondInternalErr(w, r, "could not pay the cost of battle", err)
			return
		}

		broadcastEvent(ctx, deps.Manager, plan.GameID, model.EventWarBattleCostPaid, model.WarBattleCostPaidPayload{
			WarID: war.ID, RowNumber: game.CurrentRow,
			PayerID: player.ID, OpponentID: body.OpponentID,
			Choice: body.Choice, Surrendered: body.Surrender,
		})

		if body.Surrender {
			// Surrender opens claims and may end the war — both flip RowState.
			broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
			respond(w, http.StatusOK, map[string]any{
				"war_id":      war.ID,
				"row_number":  game.CurrentRow,
				"opponent_id": body.OpponentID,
				"choice":      body.Choice,
				"surrendered": true,
			})
			return
		}
		// Paying a cost may clear the AwaitBattleCost gate.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)

		respond(w, http.StatusOK, map[string]any{
			"war_id":      war.ID,
			"row_number":  game.CurrentRow,
			"opponent_id": body.OpponentID,
			"choice":      body.Choice,
		})
	}
}

// mwPayRefusalError is a payment refused for a reason the player can read (always a 409). It
// is returned from inside the payment's transaction, which rolls back, and answered once
// the transaction has ended.
type mwPayRefusalError string

func (e mwPayRefusalError) Error() string { return string(e) }

// errMwPayResponded stops the payment's transaction after mwApplyCostChoice has already
// written the HTTP error, so the rollback is not answered a second time.
var errMwPayResponded = errors.New("pay-battle-cost: response already written")

// mwPayBattleCostInTx is the payment's transaction (deps is its InTx's: on its queries, with
// every broadcast held until the commit): lock the game's wars, refuse while spoils are
// untaken or peace terms are open, re-read the turn order, check the caller is next and owes that opponent, refuse a break
// of their last asset that isn't a surrender, apply the choice, record it and log it, and
// apply the surrender the payment carries, and the one it forces in their other wars. A refusal
// comes back as an mwPayRefusalError, which rolls everything back. It returns the game
// row the payment was made against.
//

func mwPayBattleCostInTx(
	ctx context.Context,
	w http.ResponseWriter,
	r *http.Request,
	deps *PlanDeps,
	plan *dbgen.Plan,
	player *dbgen.Player,
	war dbgen.War,
	opponentID int64,
	choice string,
	marginaliaID, assetID1In, assetID2In int64,
	surrender bool,
) (dbgen.Game, error) {
	q := deps.Q
	if _, err := q.LockWarsByGame(ctx, plan.GameID); err != nil {
		return dbgen.Game{}, fmt.Errorf("lock wars: %w", err)
	}
	// The war as it stands under the lock: it may have ended while this call waited.
	locked, err := q.LockWarForPayment(ctx, war.ID)
	if err != nil {
		return dbgen.Game{}, fmt.Errorf("lock war: %w", err)
	}
	if locked.Status != warStatusActive {
		return dbgen.Game{}, mwPayRefusalError(mwWarOverMsg)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return dbgen.Game{}, fmt.Errorf("load game: %w", err)
	}
	snap, err := snapshotWar(ctx, q, locked)
	if err != nil {
		return dbgen.Game{}, fmt.Errorf("load war participants: %w", err)
	}
	ranks, err := warPowerRanks(ctx, q, plan.GameID)
	if err != nil {
		return dbgen.Game{}, fmt.Errorf("load rankings: %w", err)
	}
	missing, err := outstandingCostsForWar(ctx, q, snap, ranks, game.CurrentRow)
	if err != nil {
		return dbgen.Game{}, fmt.Errorf("compute outstanding costs: %w", err)
	}
	refuse := func(msg string) (dbgen.Game, error) {
		return dbgen.Game{}, mwPayRefusalError(msg)
	}
	if len(missing) == 0 {
		return refuse("no battle costs are outstanding this row")
	}
	if err := mwRefusePaymentOutOfStep(ctx, q, locked, game.CurrentRow); err != nil {
		return dbgen.Game{}, err
	}
	// Ahead of the turn order: a proposer who is no longer first (someone joined since) is
	// told to withdraw, not to wait for another payer.
	if err := mwRefuseWhileTermsOpen(ctx, q, war.ID, player.ID); err != nil {
		return dbgen.Game{}, err
	}
	if missing[0].PayerID != player.ID {
		return refuse(
			"another participant must pay their battle cost first (reverse power order)")
	}
	if !slices.Contains(missing, gamepkg.BattleCostKey{PayerID: player.ID, OpponentID: opponentID}) {
		return refuse("you do not owe a cost to that opponent this row")
	}

	if choice == gamepkg.WarCostBreakAsset && !surrender {
		if err := mwRefuseLastAssetBreak(ctx, q, player.ID, marginaliaID); err != nil {
			return dbgen.Game{}, err
		}
	}

	assetID1, assetID2, ok := mwApplyCostChoice(
		ctx, deps, player, choice, marginaliaID, assetID1In, assetID2In, w, r,
	)
	if !ok {
		return dbgen.Game{}, errMwPayResponded
	}
	if _, err := q.CreateBattleCost(ctx, dbgen.CreateBattleCostParams{
		WarID:       war.ID,
		RowNumber:   game.CurrentRow,
		PayerID:     player.ID,
		OpponentID:  opponentID,
		Choice:      choice,
		AssetID1:    assetID1,
		AssetID2:    assetID2,
		Surrendered: surrender,
		IsEntry:     false,
	}); err != nil {
		return dbgen.Game{}, fmt.Errorf("record battle cost: %w", err)
	}
	mwLog(ctx, deps, plan, game, model.SeverityDefault, fmt.Sprintf(
		"%s %s to pay the cost of battle against %s.",
		playerMark(player.ID, player.DisplayName), mwCostVerb(choice),
		playerDisplayName(ctx, q, opponentID)))
	if surrender {
		if err := mwApplySurrender(ctx, deps, plan, locked, snap, player.ID, game); err != nil {
			return dbgen.Game{}, fmt.Errorf("apply surrender: %w", err)
		}
	}
	if err := mwWithdrawEmptied(ctx, deps, plan, game, player.ID); err != nil {
		return dbgen.Game{}, err
	}
	return game, nil
}

// mwRefuseWhileTermsOpen refuses (an mwPayRefusalError) a payment while the war has open
// peace terms: nobody already in it pays until the talks end, surrender included
// (RULINGS, Make War, owner 2026-12-24). An outsider still pays to join (/join-war, ruled
// 2026-11-30), and a surrender forced by another war is no payment
// (plan_make_war_emptied.go). Read under the war's lock, which a proposal takes too.
func mwRefuseWhileTermsOpen(ctx context.Context, q *dbgen.Queries, warID, payerID int64) error {
	prop, err := q.GetOpenPeaceProposal(ctx, warID)
	switch {
	case isNoRows(err):
		return nil
	case err != nil: // a failed read is not "none"
		return fmt.Errorf("check for an open peace proposal: %w", err)
	case prop.ProposerID == payerID:
		return mwPayRefusalError(mwOwnTermsOpenMsg)
	}
	return mwPayRefusalError(mwTermsOpenMsg)
}

// The refusals of a payment while peace terms are open: to their proposer, and to anyone else.
const (
	mwOwnTermsOpenMsg = "your peace terms are still open: withdraw them before you pay or surrender"
	mwTermsOpenMsg    = "peace terms are open: nobody pays the cost of battle until the talks end"
)

// mwRefuseLastAssetBreak refuses (an mwPayRefusalError) a break that would destroy the
// payer's last live asset without their surrender (RULINGS, Make War, owner 2026-12-02).
// Counted under the wars' locks, so a plan that took another of their assets while the
// form was open is seen here, and no other move in any war can change it before this one
// commits.
func mwRefuseLastAssetBreak(ctx context.Context, q *dbgen.Queries, payerID, marginaliaID int64) error {
	live, err := mwLiveAssets(ctx, q, payerID)
	if err != nil {
		return fmt.Errorf("count the payer's assets: %w", err)
	}
	last, err := mwBreakDestroysLastAsset(ctx, q, live, marginaliaID)
	if err != nil {
		return fmt.Errorf("check the break against the payer's assets: %w", err)
	}
	if last {
		return mwPayRefusalError(mwLastAssetMsg)
	}
	return nil
}

// The refusal of a last-asset break that isn't a surrender. The client mirrors it
// (BattleCostForm) and shows these words when its copy of the assets is stale.
const mwLastAssetMsg = "This break destroys your last asset, so the payment must be your surrender."

// mwLiveAssets is a player's non-destroyed assets: what a break can still be paid with, and
// what a surrender claim can take.
func mwLiveAssets(ctx context.Context, q *dbgen.Queries, ownerID int64) ([]dbgen.Asset, error) {
	assets, err := q.ListAssetsByOwner(ctx, ownerID)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(assets, func(a dbgen.Asset) bool { return a.IsDestroyed }), nil
}

// mwBreakDestroysLastAsset reports whether tearing this marginalia would destroy the
// payer's last live asset: it is the only live asset they own, and the marginalia is its
// last intact one (breakAsset destroys an asset when its last marginalia is torn). A
// marginalia that is missing, already torn or on another asset isn't judged here:
// mwApplyBreakAsset refuses it in its own words.
func mwBreakDestroysLastAsset(
	ctx context.Context, q *dbgen.Queries, live []dbgen.Asset, marginaliaID int64,
) (bool, error) {
	if len(live) != 1 {
		return false, nil
	}
	notes, err := q.ListMarginaliaByAsset(ctx, live[0].ID)
	if err != nil {
		return false, err
	}
	intact := slices.DeleteFunc(notes, func(m dbgen.Marginalium) bool { return m.IsTorn })
	return len(intact) == 1 && intact[0].ID == marginaliaID, nil
}

// mwApplySurrender marks payer surrendered, opens a surrender claim for each
// opposing non-surrendered full participant (none if the payer has nothing to
// take), broadcasts events, and ends the war if a side is now empty. It never runs in a war
// with an open peace offer: nobody in talks can lose their last asset, since an offer opens
// only once every spoils claim is taken and nobody pays while it stands.
// The surrender is recorded at, and logged against, the row being played.
func mwApplySurrender(
	ctx context.Context,
	deps *PlanDeps,
	plan *dbgen.Plan,
	war dbgen.War,
	snap warSnapshot,
	payerID int64,
	game dbgen.Game,
) error {
	row := game.CurrentRow
	if err := deps.Q.SetWarParticipantSurrendered(ctx, dbgen.SetWarParticipantSurrenderedParams{
		WarID: war.ID, PlayerID: payerID, SurrenderedAtRow: &row,
	}); err != nil {
		return err
	}
	live, err := mwLiveAssets(ctx, deps.Q, payerID)
	if err != nil {
		return err
	}
	opponents := gamepkg.ActiveOpponents(payerID, snap.Sides, snap.Surrendered)
	if len(live) == 0 {
		// The opponents are named because one move can surrender several wars.
		names := make([]string, len(opponents))
		for i, opp := range opponents {
			names[i] = playerDisplayName(ctx, deps.Q, opp)
		}
		mwLog(ctx, deps, plan, game, model.SeverityImportant, fmt.Sprintf(
			"%s surrendered unconditionally to %s, with nothing left to seize.",
			playerDisplayName(ctx, deps.Q, payerID), joinWithAnd(names)))
	} else {
		mwLog(ctx, deps, plan, game, model.SeverityImportant, fmt.Sprintf(
			"%s surrendered unconditionally; each opponent may seize one of their assets.",
			playerDisplayName(ctx, deps.Q, payerID)))
		for _, opp := range opponents {
			if err := deps.Q.CreateSurrenderClaim(ctx, dbgen.CreateSurrenderClaimParams{
				WarID: war.ID, SurrenderedID: payerID, ClaimantID: opp,
			}); err != nil {
				return err
			}
		}
	}

	// A surrender can empty a side, end the war and change who is owed a cost.
	notePlanChanged(ctx, plan.ID)
	h, hasHub := deps.Manager.Get(war.GameID)
	if hasHub {
		h.SendEvent(ctx, model.EventWarPlayerSurrender, model.WarPlayerSurrenderPayload{
			WarID: war.ID, PlayerID: payerID, RowNumber: row,
		})
	}

	ended, reason := gamepkg.SurrenderOutcome(snap.Sides, snap.Surrendered, payerID)
	if !ended {
		return nil
	}
	if err := deps.Q.EndWar(ctx, dbgen.EndWarParams{
		ID: war.ID, EndReason: new(reason), EndedAtRow: &row,
	}); err != nil {
		return err
	}
	if hasHub {
		h.SendEvent(ctx, model.EventWarEnded, model.WarEndedPayload{
			WarID: war.ID, Reason: reason, RowNumber: row,
		})
	}
	mwLog(ctx, deps, plan, game, model.SeverityImportant,
		"The war is over — a side has fully surrendered.")
	return nil
}

// mwApplyCostChoice validates and applies one break_asset or leverage_two
// payment against the caller's assets. Shared by /pay-battle-cost and
// /join-war. Returns (assetID1, assetID2) for battle_cost record.
func mwApplyCostChoice(
	ctx context.Context,
	deps *PlanDeps,
	player *dbgen.Player,
	choice string,
	marginaliaID, assetID1In, assetID2In int64,
	w http.ResponseWriter,
	r *http.Request,
) (a1, a2 *int64, ok bool) {
	switch choice {
	case gamepkg.WarCostBreakAsset:
		return mwApplyBreakAsset(ctx, deps, player, marginaliaID, w, r)
	case gamepkg.WarCostLeverageTwo:
		return mwApplyLeverageTwo(ctx, deps, player, assetID1In, assetID2In, w, r)
	}
	respondErr(w, http.StatusBadRequest, "choice must be break_asset or leverage_two")
	return nil, nil, false
}

func mwApplyBreakAsset(
	ctx context.Context,
	deps *PlanDeps,
	player *dbgen.Player,
	marginaliaID int64,
	w http.ResponseWriter,
	r *http.Request,
) (a1, a2 *int64, ok bool) {
	// The asset's lock first, then the note and the asset as they stand under it: the
	// war's lock doesn't stop another war's payment, or a plan, moving or tearing them
	// while this one waits.
	asset, err := deps.Q.LockAssetOfMarginalia(ctx, marginaliaID)
	if err != nil {
		respondLookup(r.Context(), w, err, http.StatusNotFound, "marginalia not found")
		return nil, nil, false
	}
	m, err := deps.Q.GetMarginaliaByID(ctx, marginaliaID)
	if err != nil {
		respondLookup(r.Context(), w, err, http.StatusNotFound, "marginalia not found")
		return nil, nil, false
	}
	if asset.OwnerID != player.ID {
		respondErr(w, http.StatusForbidden, "marginalia must belong to an asset you own")
		return nil, nil, false
	}
	if asset.IsDestroyed {
		respondErr(w, http.StatusConflict, "asset is already destroyed")
		return nil, nil, false
	}
	if m.IsTorn {
		respondErr(w, http.StatusConflict, "marginalia is already torn")
		return nil, nil, false
	}
	// Canonical tear + auto-destroy (also grants secret visibility to the
	// tearer, like every other break in the codebase).
	destroyed, err := breakLockedAssetWrites(ctx, deps.Q, &asset, &m, ownBreak(player.ID))
	if err != nil {
		respondInternalErr(w, r, "could not tear marginalia", err)
		return nil, nil, false
	}
	announceBreak(ctx, deps.Q, deps.Manager, &asset, &m, ownBreak(player.ID), destroyed)
	// Neither logs the tear itself — emit the canonical
	// marginalia.torn post so the war break shows in the action log (it owns the
	// asset, so the prompt invites them to re-describe what they damaged).
	if g, gErr := deps.Q.GetGameByID(ctx, asset.GameID); gErr == nil {
		EmitMarginaliaTorn(ctx, deps.Q, deps.Manager, asset.GameID, asset, m, ownBreak(player.ID), destroyed, logRow(g))
	}
	return &asset.ID, nil, true
}

func mwApplyLeverageTwo(
	ctx context.Context,
	deps *PlanDeps,
	player *dbgen.Player,
	assetID1In, assetID2In int64,
	w http.ResponseWriter,
	r *http.Request,
) (a1, a2 *int64, ok bool) {
	if assetID1In == 0 || assetID2In == 0 || assetID1In == assetID2In {
		respondErr(w, http.StatusBadRequest, "must specify two distinct assets to leverage")
		return nil, nil, false
	}
	ids := []int64{assetID1In, assetID2In}
	// Both assets in one query, under their locks, so one leveraged by another move
	// while this payment waited is seen as spent.
	rows, err := deps.Q.LockAssetsByIDs(ctx, ids)
	if err != nil {
		respondInternalErr(w, r, "could not load assets", err)
		return nil, nil, false
	}
	assetByID := make(map[int64]dbgen.Asset, len(rows))
	for _, a := range rows {
		assetByID[a.ID] = a
	}
	for _, id := range ids {
		a, found := assetByID[id]
		if !found {
			respondErr(w, http.StatusNotFound, "asset not found")
			return nil, nil, false
		}
		if a.OwnerID != player.ID {
			respondErr(w, http.StatusForbidden, "you can only leverage your own assets")
			return nil, nil, false
		}
		if a.IsDestroyed {
			respondErr(w, http.StatusConflict, "asset is destroyed")
			return nil, nil, false
		}
		if a.IsLeveraged {
			respondErr(w, http.StatusConflict, "asset is already leveraged")
			return nil, nil, false
		}
	}
	for _, id := range ids {
		err := deps.Q.SetAssetLeveraged(ctx, dbgen.SetAssetLeveragedParams{
			ID: id, IsLeveraged: true,
		})
		if err != nil {
			respondInternalErr(w, r, "could not leverage asset", err)
			return nil, nil, false
		}
	}
	return &assetID1In, &assetID2In, true
}

// ── take-surrender-asset ─────────────────────────────────────────────────────
//
// After a player surrenders, each opposing non-surrendered full participant
// holds an unfulfilled claim to take one of the surrendered player's assets.
// Body: {"surrendered_id": int64, "asset_id": int64}
func mwTakeSurrenderAssetHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanAccess(w, r, deps.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeWar) {
			return
		}
		var body struct {
			SurrenderedID int64 `json:"surrendered_id"`
			AssetID       int64 `json:"asset_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		ctx := r.Context()
		war, ok := mwLoadWar(ctx, w, deps.Q, plan)
		if !ok {
			return
		}
		// The line names players, who cannot change under a war: read before the lock.
		players, err := deps.Q.GetPlayersByGame(ctx, plan.GameID)
		if err != nil {
			respondReadFailed(ctx, w, "could not load the players", err)
			return
		}
		ctx = withKnownPlayers(ctx, players...)

		// The claim, the asset's move and its line are one commit under the wars' locks
		// and then the asset's: a claim takes one asset, and an asset goes to one
		// claimant.
		if err := deps.InTx(ctx, func(tx *PlanDeps) error {
			return mwTakeSurrenderInTx(ctx, tx, plan, player, war.ID, body.SurrenderedID, body.AssetID)
		}); err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// Fulfilling a surrender claim clears the AwaitSurrenderClaim gate.
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"war_id":   war.ID,
			"asset_id": body.AssetID,
		})
	}
}

// mwTakeSurrenderInTx fills player's claim on surrenderedID with assetID. tx is the
// transaction's deps.
func mwTakeSurrenderInTx(
	ctx context.Context,
	tx *PlanDeps,
	plan *dbgen.Plan,
	player *dbgen.Player,
	warID, surrenderedID, assetID int64,
) error {
	q := tx.Q
	if err := holdGameOpen(ctx, q, plan.GameID, warMovesClosed); err != nil {
		return err
	}
	// No check of the war's status: a claim outlives the war its surrender ended.
	if _, err := q.LockWarsByGame(ctx, plan.GameID); err != nil {
		return fmt.Errorf("lock wars: %w", err)
	}
	game, err := q.GetGameByID(ctx, plan.GameID)
	if err != nil {
		return failedErr(ctx, "could not load game", err)
	}
	claim, err := q.GetSurrenderClaim(ctx, dbgen.GetSurrenderClaimParams{
		WarID: warID, SurrenderedID: surrenderedID, ClaimantID: player.ID,
	})
	if err != nil {
		return lookupErr(ctx, err, http.StatusNotFound, "no open surrender claim for you against that player")
	}
	if claim.FulfilledAt.Valid {
		if claim.AssetID == nil { // closed with nothing taken (mwWithdrawEmptied)
			return httpErr(http.StatusConflict, "these spoils are lost: there is nothing left to take")
		}
		return httpErr(http.StatusConflict, "claim already fulfilled")
	}

	assets, err := q.LockAssetsByIDs(ctx, []int64{assetID})
	if err != nil {
		return failedErr(ctx, "could not seize the asset", err)
	}
	if len(assets) == 0 {
		return httpErr(http.StatusNotFound, "asset not found")
	}
	asset := assets[0]
	if asset.OwnerID != surrenderedID {
		return httpErr(http.StatusForbidden, "asset does not belong to the surrendered player")
	}
	if asset.IsDestroyed {
		return httpErr(http.StatusConflict, "asset is destroyed")
	}

	// The claimant and the surrendered player are never the same, so it always moves.
	taken, _, err := takeLockedAssetWrites(ctx, q, asset, player.ID)
	if err != nil {
		return failedErr(ctx, "could not seize the asset", err)
	}
	// asset.taken and the secret grant, as for every change of hands: war.asset_seized
	// below makes a page reread the war, not the assets.
	announceTake(ctx, tx.Manager, plan.GameID, asset.ID, taken, surrenderedID, player.ID)
	if err := q.FulfillSurrenderClaim(ctx, dbgen.FulfillSurrenderClaimParams{
		ID: claim.ID, AssetID: &asset.ID,
	}); err != nil {
		return failedErr(ctx, "could not seize the asset", err)
	}
	broadcastEvent(ctx, tx.Manager, plan.GameID, model.EventWarAssetSeized, model.WarAssetSeizedPayload{
		WarID: warID, SurrenderedID: surrenderedID,
		ClaimantID: player.ID, AssetID: asset.ID,
	})
	// asset is the row as it stood before the move, so the note on a main character
	// is about the surrendered player's.
	mwLog(ctx, tx, plan, game, model.SeverityDefault, fmt.Sprintf(
		"%s seized %s from %s after their surrender.%s",
		playerMark(player.ID, player.DisplayName), assetMark(asset.ID, asset.Name),
		playerDisplayName(ctx, q, surrenderedID),
		mainCharacterNote(ctx, q, asset.IsMainCharacter, surrenderedID)))
	return mwWithdrawEmptied(ctx, tx, plan, game, surrenderedID)
}

// mwRefusePaymentOutOfStep refuses a payment whose step isn't the one in front: spoils are
// still to be taken, or an older war still owes.
func mwRefusePaymentOutOfStep(ctx context.Context, q *dbgen.Queries, war dbgen.War, row int16) error {
	if err := mwRefuseWhileSpoilsUntaken(ctx, q, war.GameID); err != nil {
		return err
	}
	return mwRefuseWhileOlderWarOwes(ctx, q, war, row)
}

// mwRefuseWhileSpoilsUntaken refuses a payment or a peace offer, in any war, while any
// spoils in the game are still to be taken: the game waits on one step at a time, and the
// row puts spoils first (RULINGS, Make War). So no two wars' spoils are open together, and
// an offer can't promise an asset a claim is about to take. Read under every war's lock,
// which a surrender holds while it opens its claims.
func mwRefuseWhileSpoilsUntaken(ctx context.Context, q *dbgen.Queries, gameID int64) error {
	claims, err := q.ListOpenSurrenderClaimsByGame(ctx, gameID)
	if err != nil {
		return failedErr(ctx, "could not check for spoils still to be taken", err)
	}
	if len(claims) > 0 {
		return httpErr(http.StatusConflict, mwSpoilsFirstMsg)
	}
	return nil
}

const mwSpoilsFirstMsg = "the spoils of war are still to be taken: nobody pays or offers peace until they are"

// mwRefuseWhileOlderWarOwes is the refusal, as an error ready to answer with, while
// an older war still owes its cost of battle on row; nil once it is settled.
func mwRefuseWhileOlderWarOwes(ctx context.Context, q *dbgen.Queries, war dbgen.War, row int16) error {
	earlier, err := earlierWarOwesCosts(ctx, q, war, row)
	if err != nil {
		return failedErr(ctx, "could not check the older war's costs", err)
	}
	if earlier {
		return httpErr(http.StatusConflict, mwEarlierWarMsg)
	}
	return nil
}

// mwEarlierWarMsg is the 409 for a payer or proposer in a younger war while an
// older war's cost of battle is still owed.
const mwEarlierWarMsg = "the older war pays its cost of battle first: wait until it is settled"

// mwWarOverMsg is the 409 for a move in a war that has ended.
const mwWarOverMsg = "war is no longer active"
