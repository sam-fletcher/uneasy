package handler

// handler/plan_host_festivity_availability.go — which Host Festivity options and
// duel targets are closed right now, and why.
//
// A player who loses their last peer mid-plan stays without a main character
// until the plan ends (owner's ruling, 2026-12-01). From that state two things
// used to break: "break yourself" errored (400 for a guest, 500 for the host's
// insisted mar), and a duel challenge against a guest who owned nothing could
// never be answered, because Propose Duel's stake step needs one asset. The
// server now decides both and says why.
//
// The answers are stored in the festivity state (FestivityAvailability), and every
// festivity save recomputes them (saveFestivity). A duel that a festivity spawned
// strips its players, so its resolution refreshes the festivity too
// (hfFestivityAfterDuel): a client reading the state never sees a guest it can
// no longer challenge as live. Each route also re-checks the same rule before
// acting and answers 409 with the same reason, so a stale tap gets a reason, not
// a stalled duel.

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// The reasons the server gives. The client draws them as they are, so they name
// no one and use no "you" or "they": a Make Demands stand-in reads the same line
// as the host, and a watcher's copy reads it as the acting player's.
const (
	reasonNoMainCharacter   = "No main character to break"
	reasonNothingToTear     = "No marginalia left to tear on the main character"
	reasonChallengerNoStake = "Nothing to stake, so no duel can be called"
	reasonTargetNoStake     = "Nothing to stake, so no duel can be taken up"
)

// hfMainCharacterIn is the one main-character lookup, over a player's assets:
// the live main character in the game, or errNoMainCharacter. hfFindMainCharacter
// and the availability pass both use it, so there is one rule for "has a main
// character".
func hfMainCharacterIn(gameID int64, assets []dbgen.Asset) (int64, error) {
	for _, a := range assets {
		if a.GameID == gameID && a.IsMainCharacter {
			return a.ID, nil
		}
	}
	return 0, errNoMainCharacter
}

// hfBreakSelfRefusalFrom returns the reason a player whose assets are given may
// not break themselves, or "" when they may. A break needs a live main character
// whose note can still be broken: a blank one is broken by being destroyed (D3),
// so it counts.
func hfBreakSelfRefusalFrom(ctx context.Context, q *dbgen.Queries, gameID int64, assets []dbgen.Asset) (string, error) {
	mcID, err := hfMainCharacterIn(gameID, assets)
	if errors.Is(err, errNoMainCharacter) {
		return reasonNoMainCharacter, nil
	}
	if err != nil {
		return "", err
	}
	breakable, err := assetIsBreakable(ctx, q, mcID)
	if err != nil {
		return "", err
	}
	if !breakable {
		return reasonNothingToTear, nil
	}
	return "", nil
}

// hfBreakSelfRefusal is hfBreakSelfRefusalFrom for a player who has no assets
// list in hand yet.
func hfBreakSelfRefusal(ctx context.Context, q *dbgen.Queries, gameID, playerID int64) (string, error) {
	assets, err := q.ListAssetsByOwner(ctx, playerID)
	if err != nil {
		return "", err
	}
	return hfBreakSelfRefusalFrom(ctx, q, gameID, assets)
}

// hfStakeRefusalFrom returns reason when the assets given hold nothing a duel
// could stake, or "" when they hold something. It mirrors the rule Propose Duel's
// stake step applies to each asset (pduelSelectStakesHandler in
// plan_propose_duel_setup.go): owned by the player, in this game, not destroyed.
// ListAssetsByOwner already drops destroyed assets. A duel needs both duellists to
// stake at least one, so the same check guards the challenger and the target.
func hfStakeRefusalFrom(gameID int64, assets []dbgen.Asset, reason string) string {
	for _, a := range assets {
		if a.GameID == gameID {
			return ""
		}
	}
	return reason
}

// hfChallengeRefusal returns the reason challengerID may not challenge targetID
// to a duel, or "" when the challenge can stand. The challenger is checked first,
// since their own state is the one they can act on.
func hfChallengeRefusal(ctx context.Context, q *dbgen.Queries, gameID, challengerID, targetID int64) (string, error) {
	challengerAssets, err := q.ListAssetsByOwner(ctx, challengerID)
	if err != nil {
		return "", err
	}
	if reason := hfStakeRefusalFrom(gameID, challengerAssets, reasonChallengerNoStake); reason != "" {
		return reason, nil
	}
	targetAssets, err := q.ListAssetsByOwner(ctx, targetID)
	if err != nil {
		return "", err
	}
	return hfStakeRefusalFrom(gameID, targetAssets, reasonTargetNoStake), nil
}

// hfCheckOf turns a refusal reason into the flag-and-reason the client draws.
func hfCheckOf(reason string) gamepkg.FestivityCheck {
	return gamepkg.FestivityCheck{Unavailable: reason != "", Reason: reason}
}

// hfComputeAvailability answers every roster player's three questions. Each
// player's assets are loaded once, and the three answers are read from that one
// list (the break needs a marginalia count on top, for the main character only).
func hfComputeAvailability(
	ctx context.Context, q *dbgen.Queries, gameID int64, roster []int64,
) (*gamepkg.FestivityAvailability, error) {
	av := &gamepkg.FestivityAvailability{
		BreakSelf:       make(map[string]gamepkg.FestivityCheck, len(roster)),
		Challenger:      make(map[string]gamepkg.FestivityCheck, len(roster)),
		ChallengeTarget: make(map[string]gamepkg.FestivityCheck, len(roster)),
	}
	for _, pid := range roster {
		assets, err := q.ListAssetsByOwner(ctx, pid)
		if err != nil {
			return nil, err
		}
		key := strconv.FormatInt(pid, 10)
		breakSelf, err := hfBreakSelfRefusalFrom(ctx, q, gameID, assets)
		if err != nil {
			return nil, err
		}
		av.BreakSelf[key] = hfCheckOf(breakSelf)
		av.Challenger[key] = hfCheckOf(hfStakeRefusalFrom(gameID, assets, reasonChallengerNoStake))
		av.ChallengeTarget[key] = hfCheckOf(hfStakeRefusalFrom(gameID, assets, reasonTargetNoStake))
	}
	return av, nil
}

// saveFestivity writes a festivity's state with its answers recomputed from the
// assets as they stand now. Every festivity save goes through it, and it takes the
// plan its caller already holds, so no extra read is needed for the game id. When
// the save sits inside a transaction, q is that transaction's queries, so the
// answers see the transaction's own writes.
func saveFestivity(ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, d ResolutionData) error {
	state := d.EnsureFestivity()
	roster, err := hfRoster(ctx, q, plan.GameID)
	if err != nil {
		return err
	}
	av, err := hfComputeAvailability(ctx, q, plan.GameID, roster)
	if err != nil {
		return err
	}
	state.Availability = av
	return saveResolutionData(ctx, q, plan.ID, d)
}

// hfFestivityAfterDuel runs when a Propose Duel resolves (announcePlanResolved).
// A festivity that spawned the duel is paused on it: its state still names the
// duel as pending, and its answers still describe the board before the duel took
// effect. This clears the pending duel, recomputes the answers, saves the
// festivity, and tells the table. A duel no festivity spawned matches nothing and
// does nothing.
func hfFestivityAfterDuel(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, duel dbgen.Plan) error {
	plans, err := q.ListPlansByGame(ctx, duel.GameID)
	if err != nil {
		return err
	}
	for i := range plans {
		parent := plans[i]
		if parent.PlanType != model.PlanHostFestivity || parent.Status != model.PlanResolving {
			continue
		}
		pending := gamepkg.LoadFestivityData(parent.ResolutionData).PendingDuelPlanID
		if pending == nil || *pending != duel.ID {
			continue
		}
		resData := loadResolutionData(parent.ResolutionData)
		resData.EnsureFestivity().PendingDuelPlanID = nil
		if err := saveFestivity(ctx, q, &parent, resData); err != nil {
			return err
		}
		broadcastEvent(manager, duel.GameID, model.EventFestivityUpdated, model.FestivityUpdatedPayload{
			PlanID: parent.ID,
		})
		broadcastRowState(ctx, q, manager, duel.GameID)
	}
	return nil
}

// hfRefuseWith writes a 409 carrying reason when the rule refuses the action, and
// reports whether it did. Every refusal is a 409, never a 400 or 500: the player
// acted on a board that has since changed, and the reason says how.
func hfRefuseWith(w http.ResponseWriter, reason string) bool {
	if reason == "" {
		return false
	}
	respondErr(w, http.StatusConflict, reason)
	return true
}

// hfRefuseGuestBreakSelf is the guest-choice check: a guest's own "break
// yourself" mar must have a main character to tear. It writes the refusal and
// reports true when it refused.
func hfRefuseGuestBreakSelf(
	ctx context.Context, deps *PlanDeps, w http.ResponseWriter, r *http.Request,
	plan *dbgen.Plan, playerID int64, isMake bool, choice string,
) bool {
	if isMake || choice != gamepkg.FestivityMarBreakSelf {
		return false
	}
	reason, err := hfBreakSelfRefusal(ctx, deps.Q, plan.GameID, playerID)
	if err != nil {
		respondInternalErr(w, r, "could not inspect your main character", err)
		return true
	}
	return hfRefuseWith(w, reason)
}

// hfRefuseChallenge is the challenge check for a guest's challenge-duel and a
// host's make: both duellists must have something to stake. It writes the
// refusal and reports true when it refused.
func hfRefuseChallenge(
	ctx context.Context, deps *PlanDeps, w http.ResponseWriter, r *http.Request,
	plan *dbgen.Plan, challengerID, targetID int64,
) bool {
	reason, err := hfChallengeRefusal(ctx, deps.Q, plan.GameID, challengerID, targetID)
	if err != nil {
		respondInternalErr(w, r, "could not check the challenge", err)
		return true
	}
	return hfRefuseWith(w, reason)
}
