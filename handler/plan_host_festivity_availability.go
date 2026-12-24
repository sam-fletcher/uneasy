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
	"fmt"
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
//
// The festivity is written under its plan lock, like every festivity route
// (hfRunLocked): a route that read the state in the instant after the duel's
// status flipped clears the pending duel itself and saves, and this must not put
// back the copy read before that route's edit. announcePlanResolved hands over
// only a *Queries (the duel's resolution is reached from the roll, make-choice and
// auto-complete paths, none of which carries a Store), so the transaction is
// opened from it (Queries.InTx) rather than from deps. Same shape as hfRunLocked:
// the plan row first (LockPlanForUpdate), every read and write through the
// transaction's queries, the announcements after the commit. Nothing is broadcast
// inside it, so there is nothing to hold back. Every caller's q is pool-backed; a
// q already inside a transaction would make this a savepoint, and the broadcasts
// below would precede the outer commit unless manager is that transaction's held
// one (deps.InTx's tx.Manager: tx.go).
func hfFestivityAfterDuel(ctx context.Context, q *dbgen.Queries, manager *hub.Manager, duel dbgen.Plan) error {
	parent, err := hfFestivityAwaitingDuel(ctx, q, &duel)
	if err != nil || parent == nil {
		return err
	}
	// The lookup only finds the candidate. Whether it still waits on the duel is
	// decided again on the locked row below: a route may have cleared it.
	cleared, err := hfClearPendingDuel(ctx, q, parent.ID, duel.ID)
	if err != nil || !cleared {
		return err
	}
	broadcastEvent(ctx, manager, duel.GameID, model.EventFestivityUpdated, model.FestivityUpdatedPayload{
		PlanID: parent.ID,
	})
	broadcastRowState(ctx, q, manager, duel.GameID)
	return nil
}

// hfFestivityAwaitingDuel returns the resolving Host Festivity paused on duel, or
// nil for a duel prepared in the ordinary way. It is the only link from a duel to
// the festivity that started it, held from the accept until the duel is resolved.
// It reads without locking. A festivity whose saved state isn't JSON is an error,
// never "not this one": the duel's takings would then skip the festivity's keeper.
func hfFestivityAwaitingDuel(ctx context.Context, q *dbgen.Queries, duel *dbgen.Plan) (*dbgen.Plan, error) {
	plans, err := q.ListPlansByGame(ctx, duel.GameID)
	if err != nil {
		return nil, err
	}
	for i := range plans {
		p := plans[i]
		if p.PlanType != model.PlanHostFestivity || p.Status != model.PlanResolving {
			continue
		}
		rd, err := gamepkg.ParseResolutionData(p.ResolutionData)
		if errors.Is(err, gamepkg.ErrResolutionDataMalformed) {
			return nil, fmt.Errorf("read festivity plan %d: %w", p.ID, err)
		}
		if f := rd.Festivity; f != nil && f.PendingDuelPlanID != nil && *f.PendingDuelPlanID == duel.ID {
			return &p, nil
		}
	}
	return nil, nil
}

// hfClearPendingDuel is hfFestivityAfterDuel's one transaction: lock the festivity
// plan's row, and if its state still names the duel, clear it and save the state
// with its answers recomputed from the board as this transaction sees it. Reports
// whether it saved. A festivity that has ended, or whose pending duel a route
// already cleared, is left alone: that route saved the state with fresh answers.
func hfClearPendingDuel(ctx context.Context, q *dbgen.Queries, parentID, duelID int64) (bool, error) {
	cleared := false
	err := q.InTx(ctx, func(tq *dbgen.Queries) error {
		locked, err := tq.LockPlanForUpdate(ctx, parentID)
		if err != nil {
			return fmt.Errorf("lock plan: %w", err)
		}
		if locked.Status != model.PlanResolving {
			return nil
		}
		resData := loadResolutionData(locked.ResolutionData)
		state := resData.EnsureFestivity()
		if state.PendingDuelPlanID == nil || *state.PendingDuelPlanID != duelID {
			return nil
		}
		state.PendingDuelPlanID = nil
		if err := saveFestivity(ctx, tq, &locked, resData); err != nil {
			return err
		}
		cleared = true
		return nil
	})
	return cleared, err
}

// hfReasonErr is the 409 carrying reason when the rule refuses the action, and nil
// when reason is empty. Every refusal is a 409, never a 400 or 500: the player
// acted on a board that has since changed, and the reason says how.
func hfReasonErr(reason string) error {
	if reason == "" {
		return nil
	}
	return httpErr(http.StatusConflict, reason)
}

// hfRefuseChallenge is the challenge check for a guest's challenge-duel and a
// host's make: both duellists must have something to stake. It returns the 409
// that refuses, or nil when the challenge can stand. q is the transaction's.
func hfRefuseChallenge(
	ctx context.Context, q *dbgen.Queries, plan *dbgen.Plan, challengerID, targetID int64,
) error {
	reason, err := hfChallengeRefusal(ctx, q, plan.GameID, challengerID, targetID)
	if err != nil {
		return fmt.Errorf("could not check the challenge: %w", err)
	}
	return hfReasonErr(reason)
}
