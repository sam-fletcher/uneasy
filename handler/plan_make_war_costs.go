package handler

// handler/plan_make_war_costs.go — Shared cost-of-battle queries used by the
// row-advance gate (turn.go) and the /pay-battle-cost route. Splitting this
// out of plan_make_war.go keeps the core plan handler readable.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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

// mwOutstandingCostsForWar returns the (payer, opponent) pairs this war is still OWED on
// the given row, in reverse-power + ascending-opponent order. A payment owed by a payer
// who owns no live assets is not owed: it is waived (mwCostsForWar), so the list the
// row-state gate, the advance gate, the pay route and the war view all read leaves it out.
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
	owed, _, err := mwCostsForWar(ctx, q, snap, ranks, row)
	return owed, err
}

// mwCostsForWar splits the unpaid (payer, opponent) pairs of a war on `row` into the pairs
// still OWED and the pairs WAIVED: a payer who owns no live assets has nothing to pay
// with, so the payment is waived (RULINGS, Make War, owner 2026-12-01). "Owns nothing" is
// the surrender claim's own count (mwClaimableAssetCount), read fresh on every call. A
// waiver is never stored as a choice: a payer who regains an asset owes again. The payer
// stays in the war, on their side, with a vote and a claim against them like anyone's;
// only the payment drops out.
//
// It returns the owed pairs and, of the waived ones, only those AHEAD of the first owed
// pair (`reached`): the table plays one payment at a time, in reverse-power order, and a
// waived payment further down the queue hasn't come up yet. Its payer may still gain an
// asset before then (an earlier payer who surrenders hands over spoils, and spoils come
// before costs), so logging "nothing left to give" early could be false. Both lists keep
// the reverse-power order.
func mwCostsForWar(
	ctx context.Context,
	q *dbgen.Queries,
	snap mwWarSnapshot,
	ranks map[int64]int16,
	row int16,
) (owed, reached []gamepkg.BattleCostKey, err error) {
	unpaid, err := mwUnpaidCostsForWar(ctx, q, snap, ranks, row)
	if err != nil {
		return nil, nil, err
	}
	hasAssets := map[int64]bool{} // a payer's count, read once however many opponents they owe
	var waived []gamepkg.BattleCostKey
	for _, k := range unpaid {
		has, seen := hasAssets[k.PayerID]
		if !seen {
			n, cErr := mwClaimableAssetCount(ctx, q, k.PayerID)
			if cErr != nil {
				return nil, nil, cErr
			}
			has = n > 0
			hasAssets[k.PayerID] = has
		}
		if has {
			owed = append(owed, k)
		} else {
			waived = append(waived, k)
		}
	}
	waived, err = mwDropPaid(ctx, q, snap.War.ID, row, waived)
	if err != nil {
		return nil, nil, err
	}
	for _, k := range unpaid { // the queue's order: waived pairs before the first owed one
		if slices.Contains(owed, k) {
			break
		}
		if slices.Contains(waived, k) {
			reached = append(reached, k)
		}
	}
	return owed, reached, nil
}

// mwDropPaid removes from `waived` the pairs the ledger now records as paid. The unpaid
// list and the asset counts above are separate statements, so a payment that commits in
// between (its break and its ledger row are one transaction) can show the payer's asset
// gone and the pair still unpaid: a torn read. The count came last, so a payer found to
// own nothing because of that payment has its ledger row by now, and this second look at
// the ledger finds it. A payer who owns nothing for any other reason has no row to find.
func mwDropPaid(
	ctx context.Context, q *dbgen.Queries, warID int64, row int16, waived []gamepkg.BattleCostKey,
) ([]gamepkg.BattleCostKey, error) {
	if len(waived) == 0 {
		return nil, nil
	}
	paid := map[gamepkg.BattleCostKey]bool{}
	seen := map[int64]bool{}
	for _, k := range waived {
		if seen[k.PayerID] {
			continue
		}
		seen[k.PayerID] = true
		rows, err := q.ListBattleCostsByPayerForRow(ctx, dbgen.ListBattleCostsByPayerForRowParams{
			WarID: warID, RowNumber: row, PayerID: k.PayerID,
		})
		if err != nil {
			return nil, err
		}
		for _, bc := range rows {
			paid[gamepkg.BattleCostKey{PayerID: bc.PayerID, OpponentID: bc.OpponentID}] = true
		}
	}
	return slices.DeleteFunc(waived, func(k gamepkg.BattleCostKey) bool { return paid[k] }), nil
}

// mwUnpaidCostsForWar is the war's unpaid pairs on the row before any waiver: everyone
// active owes one payment per active opponent, less what the ledger already records.
func mwUnpaidCostsForWar(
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

// ── Waiver log ──────────────────────────────────────────────────────────────
//
// The waiver itself is derived (mwCostsForWar) and so can't be missed by any reader. What
// has to happen exactly once is the log line, and the readers that find a waiver are
// many: a payment landing, a joiner's, a row advancing, every client loading the table.
// Posting where a payment completes was rejected: a payer who owns nothing when the row
// begins, or the older war's waiver that frees the younger, has no payment to hang the
// post on, and a game parked with a stuck payment before this rule would stay stuck
// without a line. Instead every reader that sees a waiver REACHED in the queue settles it
// (mwSettledOutstandingCosts): PostWarCostWaiver claims the pair in war_cost_waivers and
// inserts the post in one statement, so only the claimant posts and a failure leaves
// neither. No lock on the game row, no lock held across a post, and no foreign key from
// the claim to the war (migration 065 says why: a join and a reader would deadlock).

// mwSettledOutstandingCosts is mwOutstandingCostsForWars that also logs the waivers the
// table has reached, in one pass over the wars: the row-state gate and the advance gate
// call it, so a waiver is logged as soon as anyone looks, and before the row can go past
// it. A game parked with a stuck payment unsticks on its next load and says why.
//
// Wars are taken oldest first, and only the front war's waivers are logged: while an older
// war still owes a payment this war isn't paying (RULINGS, Make War), and what it waives
// is logged when its turn comes, so the log reads in play order. Within a war only the
// waived pairs ahead of the first owed one count (mwCostsForWar).
//
// Inside a transaction it logs NOTHING (dbgen.Queries.InTx): the join and step 5 read the
// row state under their own transaction and may still be refused and roll back, and a line
// broadcast before that would stay on open tables though it never happened, then be posted
// again by the next reader. The broadcastRowState each of them runs after it commits does
// the logging. The owed list it returns is the same either way.
//
// Best effort, like every log line: a failure is warned about and the next reader tries
// again; nothing here can change who owes what. `manager` may be nil (a reader with no
// hub): the line is saved and shows on the next load.
func mwSettledOutstandingCosts(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game dbgen.Game,
	wars []dbgen.War,
) (map[int64][]gamepkg.BattleCostKey, error) {
	out := map[int64][]gamepkg.BattleCostKey{}
	if len(wars) == 0 {
		return out, nil
	}
	ranks, err := mwPowerRanks(ctx, q, game.ID)
	if err != nil {
		return nil, err
	}
	olderOwes := false
	settle := !q.InTx()
	for _, w := range wars { // ListActiveWarsByGame is ordered by id: oldest first
		snap, err := mwSnapshotWar(ctx, q, w)
		if err != nil {
			return nil, err
		}
		owed, reached, err := mwCostsForWar(ctx, q, snap, ranks, game.CurrentRow)
		if err != nil {
			return nil, err
		}
		if len(owed) > 0 {
			out[w.ID] = owed
		}
		if settle && !olderOwes {
			for _, k := range reached {
				mwPostWaiver(ctx, q, manager, game, w, k)
			}
		}
		olderOwes = olderOwes || len(owed) > 0
	}
	return out, nil
}

// mwOutstandingCostsAfterWaivers is mwOutstandingCostsForGame for the advance gate: it logs
// the waived payments first, so the row never moves past one unlogged.
func mwOutstandingCostsAfterWaivers(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game *dbgen.Game,
) (map[int64][]gamepkg.BattleCostKey, error) {
	wars, err := q.ListActiveWarsByGame(ctx, game.ID)
	if err != nil {
		return nil, err
	}
	return mwSettledOutstandingCosts(ctx, q, manager, *game, wars)
}

// mwPostWaiver logs one waived payment, once: PostWarCostWaiver returns the post only to
// the call whose claim landed. The line is anchored to the row being played (logRow) and
// reaches the open tables here, by whichever reader won.
func mwPostWaiver(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	game dbgen.Game,
	war dbgen.War,
	k gamepkg.BattleCostKey,
) {
	data, err := json.Marshal(map[string]any{"plan_id": war.OriginPlanID})
	if err != nil {
		return
	}
	post, err := q.PostWarCostWaiver(ctx, dbgen.PostWarCostWaiverParams{
		GameID: game.ID, WarID: war.ID, RowNumber: game.CurrentRow,
		PayerID: k.PayerID, OpponentID: k.OpponentID,
		Body: normalizeLogBody(fmt.Sprintf(
			"%s had nothing left to give, so the cost of battle against %s is waived.",
			playerDisplayName(ctx, q, k.PayerID), playerDisplayName(ctx, q, k.OpponentID))),
		PostRow: logRow(game), PlanID: war.OriginPlanID, Severity: model.SeverityDefault,
		SystemData: data,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return // another reader holds the claim and has posted it
	}
	if err != nil {
		loggerFromContext(ctx).WarnContext(ctx, "war waivers: could not log a waived payment",
			"war_id", war.ID, "err", err)
		return
	}
	broadcastSystemPost(manager, game.ID, post)
}

// mwOutstandingCostsForWars returns the outstanding costs (war_id → owed payments) on `row`
// for a caller that already holds the active wars (the row-state snapshot). With no wars it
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
