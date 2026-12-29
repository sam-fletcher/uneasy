package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── Elect Champion ────────────────────────────────────────────────────────────

// pduelElectChampionHandler: POST /api/plans/:planId/elect-champion
// Body: {"asset_id": N | null}. If asset_id is null or omitted, the player is
// signalling "I'll fight myself." If present, the asset must be a peer owned
// by the caller. The initiative-holder must declare first so the other side's
// UI knows when to unlock.
func pduelElectChampionHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanProposeDuel)
		if !ok {
			return
		}
		if !pduelIsParticipant(plan, player.ID) {
			respondErr(w, http.StatusForbidden, "only duellists may elect a champion")
			return
		}

		var body struct {
			AssetID *int64 `json:"asset_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		ctx := r.Context()
		var unchanged bool
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			unchanged, inErr = pduelElectChampionInTx(ctx, tx.Q, plan.ID, player.ID, body.AssetID)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		// No-op guard: if the duellist's choice is unchanged, don't re-broadcast
		// or (most importantly) re-log. The client commits a single final choice,
		// but this also defends against any redundant calls.
		if unchanged {
			respond(w, http.StatusOK, map[string]any{
				"plan_id": plan.ID, "player_id": player.ID, "asset_id": body.AssetID,
			})
			return
		}

		if h, ok := deps.Manager.Get(plan.GameID); ok {
			var aid int64
			if body.AssetID != nil {
				aid = *body.AssetID
			}
			h.SendEvent(ctx, model.EventDuelChampionElected, model.DuelChampionElectedPayload{
				PlanID: plan.ID, PlayerID: player.ID, AssetID: aid,
			})
		}

		// Log in narrative terms: the duellist is their main character, who either
		// steps up themselves or sends another peer in their stead. Naming the MC
		// (not the out-of-game player) keeps the log in-fiction.
		duellistName := playerDisplayName(ctx, deps.Q, player.ID)
		if mc, mcErr := deps.Q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
			GameID: plan.GameID, OwnerID: player.ID,
		}); mcErr == nil {
			duellistName = mc.Name
		}
		if body.AssetID != nil {
			pduelLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
				"%s elects %s as their champion.",
				duellistName, assetDisplayName(ctx, deps.Q, *body.AssetID)))
		} else {
			pduelLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
				"%s will fight for themselves.", duellistName))
		}

		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID, "player_id": player.ID, "asset_id": body.AssetID,
		})
	}
}

// pduelElectChampionInTx is elect-champion's transaction (q is on it): lock the plan,
// then validate the nomination and record it on the row as it now stands, so the
// other duellist's election, saved at the same moment, is never overwritten with an
// old copy. It reports whether the choice was already recorded (nothing is saved).
// A refusal comes back as an *httpError, which rolls back.
func pduelElectChampionInTx(
	ctx context.Context, q *dbgen.Queries, planID, seat int64, assetID *int64,
) (unchanged bool, err error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return false, fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return false, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	state := resData.EnsureDuel()

	if state.Phase != duelPhaseSetup {
		return false, httpErr(http.StatusConflict, "champions can only be elected during setup")
	}
	// Champion election is optional and simultaneous: either duellist may
	// nominate a peer (or pass nil to fight in person) at any time during
	// setup, and may change their mind until staking begins. It gates
	// nothing — the phase advances on the stake-count reveal alone.

	if assetID != nil {
		asset, getErr := q.GetAssetByID(ctx, *assetID)
		if getErr != nil {
			return false, lookupErr(ctx, getErr, http.StatusNotFound, "asset not found")
		}
		if asset.GameID != plan.GameID || asset.OwnerID != seat {
			return false, httpErr(http.StatusForbidden, "you do not own this asset")
		}
		if asset.AssetType != model.AssetPeer {
			return false, httpErr(http.StatusBadRequest, "champion must be a peer asset")
		}
	}

	var current *int64
	declared := state.TargetChampionDeclared
	if seat == plan.PreparerID {
		current = state.PreparerChampionID
		declared = state.PreparerChampionDeclared
	} else {
		current = state.TargetChampionID
	}
	// "Fight for myself" is nil, so a first nil call also looks unchanged; it must
	// still be recorded (the declared flag), or nothing could tell that this
	// duellist has taken the duel's first step.
	if declared && ((current == nil && assetID == nil) ||
		(current != nil && assetID != nil && *current == *assetID)) {
		return true, nil
	}

	if seat == plan.PreparerID {
		state.PreparerChampionID = assetID
		state.PreparerChampionDeclared = true
	} else {
		state.TargetChampionID = assetID
		state.TargetChampionDeclared = true
	}
	if err := saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return false, fmt.Errorf("could not save champion: %w", err)
	}
	return false, nil
}

// ── Select Stakes ─────────────────────────────────────────────────────────────

// pduelSelectStakesHandler: POST /api/plans/:planId/select-stakes
// Body: {"asset_ids": [N, ...]}
//
// A single combined commit: the duellist picks which assets to stake (the count
// is len(asset_ids), which must be 1..1+their esteem status). The server rolls
// and tucks a hidden d6 under each. A duellist's stakes — and even their count —
// stay hidden from the opponent until BOTH have committed (see GetDuelState),
// preserving the rules' simultaneous blind reveal. Once both have committed, the
// duel advances straight to the bouts.
func pduelSelectStakesHandler(deps *PlanDeps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, player, ok := requirePlanForExtraRoute(w, r, deps.Q, model.PlanProposeDuel)
		if !ok {
			return
		}
		if !pduelIsParticipant(plan, player.ID) {
			respondErr(w, http.StatusForbidden, "only duellists may stake assets")
			return
		}

		var body struct {
			AssetIDs []int64 `json:"asset_ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}

		ctx := r.Context()
		var res pduelStaked
		err := deps.InTx(ctx, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = pduelSelectStakesInTx(ctx, tx.Q, plan.ID, player.ID, body.AssetIDs)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		bothCommitted, prepCount, targCount := res.bothCommitted, res.prepCount, res.targCount
		createdStakes := res.stakes

		// Narrate ONLY once both sides have committed. Logging on the first commit
		// would reveal that side's count to the opponent before they choose,
		// handing the second mover a last-mover advantage — so we hold the
		// narration and reveal both counts together. (The assets themselves stay
		// secret until the duel resolves; we name only counts + the duellists.)
		if bothCommitted {
			duellistName := func(pid int64) string {
				if mc, mcErr := deps.Q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
					GameID: plan.GameID, OwnerID: pid,
				}); mcErr == nil {
					return mc.Name
				}
				return playerDisplayName(ctx, deps.Q, pid)
			}
			stakeWord := func(c int16) string {
				if c == 1 {
					return "stake"
				}
				return "stakes"
			}
			logCommit := func(pid int64, count int16) {
				pduelLog(ctx, deps, plan, model.SeverityDefault, fmt.Sprintf(
					"%s lays %d %s on the line, each guarding a hidden die.",
					duellistName(pid), count, stakeWord(count)))
			}
			logCommit(plan.PreparerID, prepCount)
			if plan.TargetPlayerID != nil {
				logCommit(*plan.TargetPlayerID, targCount)
			}

			// Reveal and move to the bouts. The waiting duellist needs a duel event
			// to refetch and leave the setup panel.
			broadcastEvent(
				ctx,
				deps.Manager,
				plan.GameID,
				model.EventDuelStakesSelected,
				model.DuelStakesSelectedPayload{
					PlanID: plan.ID,
					View:   duelStateForTable(ctx, deps.Q, plan.ID),
				},
			)
		}
		broadcastRowState(ctx, deps.Q, deps.Manager, plan.GameID)
		respond(w, http.StatusOK, map[string]any{
			"plan_id": plan.ID, "staked": len(body.AssetIDs), "stakes": createdStakes,
		})
	}
}

// pduelStaked is what a committed select-stakes leaves for the announcement: the
// caller's own stakes and, once both sides are in, the counts that were revealed.
type pduelStaked struct {
	stakes               []dbgen.DuelStakedAsset
	prepCount, targCount int16
	bothCommitted        bool
}

// pduelCheckStakeCommit validates one seat's stake commit on the locked plan: how many
// it may stake (1 to 1 + its esteem status), that it has not committed already, and that
// each asset is its own, live and listed once. It reads through q (the transaction's).
func pduelCheckStakeCommit(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, seat int64, assetIDs []int64,
) error {
	var err error
	// The count is whatever the duellist selected: at least one, at most
	// 1 + their esteem status.
	rank, err := playerRankInCategory(ctx, q, plan.GameID, seat, model.CategoryEsteem)
	if err != nil {
		return fmt.Errorf("could not load esteem rank: %w", err)
	}
	n := int16(len(assetIDs))
	if n < 1 {
		return httpErr(http.StatusBadRequest, "stake at least one asset")
	}
	if n > gamepkg.MaxStakes(rank) {
		return httpErr(http.StatusBadRequest,
			fmt.Sprintf("staking %d exceeds your maximum of %d", n, gamepkg.MaxStakes(rank)))
	}

	// Reject a second commit.
	existing, err := q.ListDuelStakesByPlanPlayer(ctx, dbgen.ListDuelStakesByPlanPlayerParams{
		PlanID: plan.ID, PlayerID: seat,
	})
	if err != nil {
		return fmt.Errorf("could not load existing stakes: %w", err)
	}
	if len(existing) > 0 {
		return httpErr(http.StatusConflict, "you have already committed your stakes")
	}

	// Validate each asset: owned, non-destroyed (already-leveraged is fine).
	// One batched read for the lot (was one lookup per stake); a repeated
	// id is rejected rather than staked twice.
	assetRows, err := q.ListAssetsByIDs(ctx, assetIDs)
	if err != nil {
		return fmt.Errorf("could not load assets: %w", err)
	}
	assetByID := make(map[int64]dbgen.Asset, len(assetRows))
	for _, a := range assetRows {
		assetByID[a.ID] = a
	}
	seen := make(map[int64]bool, len(assetIDs))
	for _, aid := range assetIDs {
		if seen[aid] {
			return httpErr(http.StatusBadRequest, fmt.Sprintf("asset %d is listed twice", aid))
		}
		seen[aid] = true
		asset, found := assetByID[aid]
		if !found {
			return httpErr(http.StatusNotFound, fmt.Sprintf("asset %d not found", aid))
		}
		if asset.GameID != plan.GameID || asset.OwnerID != seat {
			return httpErr(http.StatusForbidden, fmt.Sprintf("you do not own asset %d", aid))
		}
		if asset.IsDestroyed {
			return httpErr(http.StatusBadRequest, fmt.Sprintf("asset %d is destroyed", aid))
		}
	}
	return nil
}

// pduelSelectStakesInTx is select-stakes' transaction (q is on it): lock the plan,
// validate the commit on the row as it now stands, insert the stakes, and count both
// sides' stake rows. The count is taken under the lock, so of two commits at once the
// second always sees the first's rows and is the one that advances the duel to its
// bouts; the phase write is from the locked copy, so it cannot be lost either. A
// refusal comes back as an *httpError, which rolls everything back, stakes included.
func pduelSelectStakesInTx(
	ctx context.Context, q *dbgen.Queries, planID, seat int64, assetIDs []int64,
) (pduelStaked, error) {
	plan, err := q.LockPlanForUpdate(ctx, planID)
	if err != nil {
		return pduelStaked{}, fmt.Errorf("lock plan: %w", err)
	}
	if plan.Status != model.PlanResolving {
		return pduelStaked{}, httpErr(http.StatusConflict, "plan is not in resolving status")
	}
	resData := loadResolutionData(plan.ResolutionData)
	state := resData.EnsureDuel()
	if state.Phase != duelPhaseSetup {
		return pduelStaked{}, httpErr(http.StatusConflict, "stakes are chosen during setup")
	}

	if err = pduelCheckStakeCommit(ctx, q, &plan, seat, assetIDs); err != nil {
		return pduelStaked{}, err
	}

	// Create stakes with a hidden d6 per asset. Collect them so the caller
	// can see their own hidden dice in the response without polling.
	res := pduelStaked{stakes: make([]dbgen.DuelStakedAsset, 0, len(assetIDs))}
	for _, aid := range assetIDs {
		face := rollDie()
		stake, errStake := q.CreateDuelStake(ctx, dbgen.CreateDuelStakeParams{
			PlanID:    plan.ID,
			PlayerID:  seat,
			AssetID:   aid,
			HiddenDie: face,
		})
		if errStake != nil {
			return pduelStaked{}, fmt.Errorf("could not create stake: %w", errStake)
		}
		res.stakes = append(res.stakes, stake)
	}

	// Determine commit state from the stake rows themselves — never from a
	// count written into resolution_data, which is sent to every client and
	// would leak this side's count to the opponent before both have committed.
	allStakes, err := q.ListDuelStakesByPlan(ctx, plan.ID)
	if err != nil {
		return pduelStaked{}, fmt.Errorf("could not load stakes: %w", err)
	}
	for i := range allStakes {
		if allStakes[i].PlayerID == plan.PreparerID {
			res.prepCount++
		} else {
			res.targCount++
		}
	}
	res.bothCommitted = res.prepCount > 0 && res.targCount > 0
	if res.bothCommitted {
		// Both sides are in — now it's safe to record the (about-to-be-public)
		// counts and advance straight to the bouts.
		state.PreparerStakeCount = res.prepCount
		state.TargetStakeCount = res.targCount
		state.Phase = duelPhaseBouts
		state.CurrentBout = 0
	}
	if err := saveResolutionData(ctx, q, plan.ID, resData); err != nil {
		return pduelStaked{}, fmt.Errorf("could not save stakes: %w", err)
	}
	return res, nil
}
