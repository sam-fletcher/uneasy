package handler

// handler/plan_make_war_costs.go — Shared cost-of-battle queries used by the
// row-advance gate (turn.go) and the /pay-battle-cost route. Splitting this
// out of plan_make_war.go keeps the core plan handler readable.

import (
	"context"
	"errors"
	"maps"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// mwPowerRanks returns a player_id → power rank map for the game. Empty rank
// slots (PlayerID == nil) are skipped. Used for reverse-power ordering.
func mwPowerRanks(ctx context.Context, q *dbgen.Queries, gameID int64) (map[int64]int16, error) {
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	out := map[int64]int16{}
	for _, r := range rankings {
		if r.Category != model.CategoryPower || r.PlayerID == nil {
			continue
		}
		out[*r.PlayerID] = r.Rank
	}
	return out, nil
}

// mwWarSnapshot captures what the cost-of-battle calculation needs for one war.
//
// A participant is in the war or not: a late joiner pays as they join
// (plan_make_war_join.go), so no one stands half in.
type mwWarSnapshot struct {
	War         dbgen.War
	Active      []int64         // non-surrendered participants
	Sides       map[int64]int16 // participants → side (incl. surrendered)
	Surrendered map[int64]bool
}

func mwSnapshotWar(ctx context.Context, q *dbgen.Queries, war dbgen.War) (mwWarSnapshot, error) {
	parts, err := q.ListWarParticipants(ctx, war.ID)
	if err != nil {
		return mwWarSnapshot{}, err
	}
	snap := mwWarSnapshot{
		War:         war,
		Sides:       map[int64]int16{},
		Surrendered: map[int64]bool{},
	}
	for _, p := range parts {
		snap.Sides[p.PlayerID] = p.Side
		if p.SurrenderedAtRow != nil {
			snap.Surrendered[p.PlayerID] = true
		} else {
			snap.Active = append(snap.Active, p.PlayerID)
		}
	}
	return snap, nil
}

// mwOutstandingCostsForWar returns the unpaid (payer, opponent) pairs for this
// war on the given row, in reverse-power + ascending-opponent order.
//
// Returns no costs while the war hasn't actually begun: a Make War plan sits
// in the public record until its delay reveal closes (plan.row_number stays
// NULL), and the rules state cost of battle starts the row *after* the
// declaration scene resolves — i.e. only when row > plan.row_number.
func mwOutstandingCostsForWar(
	ctx context.Context,
	q *dbgen.Queries,
	snap mwWarSnapshot,
	ranks map[int64]int16,
	row int16,
) ([]gamepkg.BattleCostKey, error) {
	plan, err := q.GetPlanByID(ctx, snap.War.OriginPlanID)
	if err != nil {
		return nil, err
	}
	if plan.RowNumber == nil || row <= *plan.RowNumber {
		return nil, nil
	}
	paid := map[gamepkg.BattleCostKey]bool{}
	for _, p := range snap.Active {
		rows, err := q.ListBattleCostsByPayerForRow(ctx, dbgen.ListBattleCostsByPayerForRowParams{
			WarID:     snap.War.ID,
			RowNumber: row,
			PayerID:   p,
		})
		if err != nil {
			return nil, err
		}
		for _, bc := range rows {
			paid[gamepkg.BattleCostKey{PayerID: bc.PayerID, OpponentID: bc.OpponentID}] = true
		}
	}
	return gamepkg.MissingBattleCosts(snap.Active, snap.Sides, ranks, snap.Surrendered, paid), nil
}

// mwOutstandingCostsForGame aggregates outstanding costs across every active
// war in the game on `row`. The returned map is war_id → missing payments.
func mwOutstandingCostsForGame(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	row int16,
) (map[int64][]gamepkg.BattleCostKey, error) {
	wars, err := q.ListActiveWarsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	return mwOutstandingCostsForWars(ctx, q, gameID, wars, row)
}

// mwOutstandingCostsForWars is mwOutstandingCostsForGame for a caller that
// already holds the active wars (the row-state snapshot). With no wars it
// reads nothing — the common case on every row-state computation.
func mwOutstandingCostsForWars(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	wars []dbgen.War,
	row int16,
) (map[int64][]gamepkg.BattleCostKey, error) {
	if len(wars) == 0 {
		return map[int64][]gamepkg.BattleCostKey{}, nil
	}
	ranks, err := mwPowerRanks(ctx, q, gameID)
	if err != nil {
		return nil, err
	}
	out := map[int64][]gamepkg.BattleCostKey{}
	for _, w := range wars {
		snap, err := mwSnapshotWar(ctx, q, w)
		if err != nil {
			return nil, err
		}
		missing, err := mwOutstandingCostsForWar(ctx, q, snap, ranks, row)
		if err != nil {
			return nil, err
		}
		if len(missing) > 0 {
			out[w.ID] = missing
		}
	}
	return out, nil
}

// mwBattleCostWaitees names the players the cost-of-battle gate can act on: the
// OLDER war's turn only, whichever war that is. The game waits on one step at a
// time (RULINGS, Make War), so with two wars owing on the row the older one (the
// lowest war id) pays first and the younger waits, however many payers it has.
// `outstanding` is mwOutstandingCostsForWars' war_id → missing-payments map.
//
// Within that war it is usually the next payer: payment runs in strict
// reverse-power order and mwPayBattleCostHandler takes a payment only from the
// front of the queue, so naming the others would notify players the server would
// answer "another participant must pay first".
//
// A war with an OPEN PEACE PROPOSAL is waiting on the vote instead: proposing
// peace IS the proposer's cost-of-battle choice for the row (see
// mwProposePeaceHandler), and nobody can pay while it stands. It names every
// voter who hasn't accepted, and holds its own war's turn, so a younger war still
// waits behind it. Naming the payers there told the player holding Accept/Reject
// that the table was waiting on everyone but them.
func mwBattleCostWaitees(
	ctx context.Context,
	q *dbgen.Queries,
	outstanding map[int64][]gamepkg.BattleCostKey,
) ([]int64, error) {
	if len(outstanding) == 0 {
		return nil, nil
	}
	warID := slices.Min(slices.Collect(maps.Keys(outstanding)))
	awaiting, open, err := mwPeaceAwaitees(ctx, q, warID)
	if err != nil {
		return nil, err
	}
	if open {
		return awaiting, nil
	}
	// Payment runs in strict reverse-power order (mwPayBattleCostHandler refuses
	// anyone but the front of the queue), so only that one player can act in this
	// war.
	return []int64{outstanding[warID][0].PayerID}, nil
}

// mwEarlierWarOwesCosts reports whether a war older than `war` still has costs of
// battle outstanding on `row`. The older war's turn comes first, so a payment or
// a peace proposal in the younger war is refused until the older is paid
// (RULINGS, Make War: the cost of battle is paid one war at a time).
func mwEarlierWarOwesCosts(
	ctx context.Context,
	q *dbgen.Queries,
	war dbgen.War,
	row int16,
) (bool, error) {
	wars, err := q.ListActiveWarsByGame(ctx, war.GameID)
	if err != nil {
		return false, err
	}
	earlier := make([]dbgen.War, 0, len(wars))
	for _, w := range wars {
		if w.ID < war.ID {
			earlier = append(earlier, w)
		}
	}
	owed, err := mwOutstandingCostsForWars(ctx, q, war.GameID, earlier, row)
	if err != nil {
		return false, err
	}
	return len(owed) > 0, nil
}

// mwWaitsOnOlderWar reports whether `war` has something owed this row (a cost, or a
// peace proposal left open: owes) but must wait behind an older war that owes costs.
// A war with nothing owed waits on nobody.
func mwWaitsOnOlderWar(ctx context.Context, q *dbgen.Queries, war dbgen.War, row int16, owes bool) (bool, error) {
	if war.Status != warStatusActive || !owes {
		return false, nil
	}
	return mwEarlierWarOwesCosts(ctx, q, war, row)
}

// mwRefuseWhileOlderWarOwes answers the request and reports true when an older war still
// owes its cost of battle on `row` (the payment, proposal or vote must wait), or when the
// check itself failed.
func mwRefuseWhileOlderWarOwes(w http.ResponseWriter, r *http.Request, deps *PlanDeps, war dbgen.War, row int16) bool {
	earlier, err := mwEarlierWarOwesCosts(r.Context(), deps.Q, war, row)
	if err != nil {
		respondInternalErr(w, r, "could not check the older war's costs", err)
		return true
	}
	if earlier {
		respondErr(w, http.StatusConflict, mwEarlierWarMsg)
	}
	return earlier
}

// mwEarlierWarMsg is the 409 for a payer or proposer in a younger war while an
// older war's cost of battle is still owed.
const mwEarlierWarMsg = "the older war pays its cost of battle first: wait until it is settled"

// mwPeaceAwaitees returns the active participants who still owe a vote on this
// war's open peace proposal, and whether a proposal is open at all. No open
// proposal is the common case, not an error.
func mwPeaceAwaitees(ctx context.Context, q *dbgen.Queries, warID int64) ([]int64, bool, error) {
	prop, err := q.GetOpenPeaceProposal(ctx, warID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, nil
		}
		return nil, false, err
	}
	active, err := q.ListActiveWarParticipants(ctx, warID)
	if err != nil {
		return nil, false, err
	}
	votes, err := q.ListPeaceVotes(ctx, prop.ID)
	if err != nil {
		return nil, false, err
	}
	accepted := make(map[int64]bool, len(votes))
	for _, v := range votes {
		if v.Accepted {
			accepted[v.PlayerID] = true
		}
	}
	activeIDs := make([]int64, len(active))
	for i, a := range active {
		activeIDs[i] = a.PlayerID
	}
	return gamepkg.PeaceAwaiting(activeIDs, accepted), true, nil
}

// mwOutstandingSurrenderClaimsForGame returns surrender claims in the game that
// still block row advance: unfulfilled (the opponent has not taken an asset)
// AND fulfillable (the surrendered player still owns at least one non-destroyed
// asset for an opponent to take).
//
// A surrendered player can be left with zero claimable assets — every asset
// destroyed paying the cost of battle, or already seized by an earlier
// claimant. The rules let each opponent take "one asset of their choice", but
// when there is nothing left to take the claim can never be fulfilled. Treating
// such claims as outstanding would gate the row forever (a soft-lock), so they
// are filtered out here: with no claimable assets the seizure resolves as a
// no-op and the row may advance.
func mwOutstandingSurrenderClaimsForGame(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
) ([]dbgen.WarSurrenderClaim, error) {
	claims, err := q.ListOpenSurrenderClaimsByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	return mwFulfillableSurrenderClaims(ctx, q, claims)
}

// mwFulfillableSurrenderClaims filters a set of unfulfilled surrender claims
// down to the ones an opponent can actually act on: those whose surrendered
// player still owns at least one non-destroyed asset to seize.
//
// This is the single source of truth for "is this claim outstanding", shared by
// the row-advance gate (mwOutstandingSurrenderClaimsForGame) and the war-state
// view (buildWarState) so the two can't drift on what counts as actionable. A
// surrendered player can be left with zero claimable assets — every asset
// destroyed paying the cost of battle, or already seized by an earlier claimant
// — in which case the claim can never be fulfilled and is dropped here.
func mwFulfillableSurrenderClaims(
	ctx context.Context,
	q *dbgen.Queries,
	claims []dbgen.WarSurrenderClaim,
) ([]dbgen.WarSurrenderClaim, error) {
	if len(claims) == 0 {
		return nil, nil
	}
	// Cache per surrendered player — several opponents may hold claims against
	// the same player, and the claimable pool only depends on the surrendered
	// player's assets.
	fulfillable := map[int64]bool{}
	out := make([]dbgen.WarSurrenderClaim, 0, len(claims))
	for _, c := range claims {
		has, seen := fulfillable[c.SurrenderedID]
		if !seen {
			n, err := mwClaimableAssetCount(ctx, q, c.SurrenderedID)
			if err != nil {
				return nil, err
			}
			has = n > 0
			fulfillable[c.SurrenderedID] = has
		}
		if has {
			out = append(out, c)
		}
	}
	return out, nil
}

// mwClaimableAssetCount reports how many non-destroyed assets a surrendered
// player still owns — the pool an opponent may seize via /take-surrender-asset.
func mwClaimableAssetCount(ctx context.Context, q *dbgen.Queries, ownerID int64) (int, error) {
	assets, err := q.ListAssetsByOwner(ctx, ownerID)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, a := range assets {
		if !a.IsDestroyed {
			n++
		}
	}
	return n, nil
}

// mwBroadcastBattleCostsDue sends war.battle_cost_due for each active war on
// the game. Silent on DB errors — this is best-effort notification.
func mwBroadcastBattleCostsDue(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	row int16,
) {
	wars, err := q.ListActiveWarsByGame(ctx, gameID)
	if err != nil || len(wars) == 0 {
		return
	}
	ranks, err := mwPowerRanks(ctx, q, gameID)
	if err != nil {
		return
	}
	h, hasHub := manager.Get(gameID)
	if !hasHub {
		return
	}
	for _, w := range wars {
		snap, err := mwSnapshotWar(ctx, q, w)
		if err != nil {
			continue
		}
		missing, err := mwOutstandingCostsForWar(ctx, q, snap, ranks, row)
		if err != nil || len(missing) == 0 {
			continue
		}
		byPayer := map[int64][]int64{}
		order := []int64{}
		for _, k := range missing {
			if _, seen := byPayer[k.PayerID]; !seen {
				order = append(order, k.PayerID)
			}
			byPayer[k.PayerID] = append(byPayer[k.PayerID], k.OpponentID)
		}
		payers := make([]model.CostOwedByPlayer, 0, len(order))
		for _, p := range order {
			payers = append(payers, model.CostOwedByPlayer{PlayerID: p, OpponentIDs: byPayer[p]})
		}
		h.BroadcastEvent(model.EventWarBattleCostDue, model.WarBattleCostDuePayload{
			WarID: w.ID, RowNumber: row, Payers: payers,
		})
	}
}
