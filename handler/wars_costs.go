package handler

// handler/wars_costs.go — the cost of battle as the whole game reads it: who owes
// whom on a row, who must act, and the event that says so. A war outlasts the plan
// that declared it, so the row advance, the row state, the endgame vote and the war
// views read these, as Make War's own moves do.

import (
	"context"
	"errors"
	"maps"
	"slices"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// warReader is what the war rules read. *dbgen.Queries answers from the database, which is how the
// moves read, inside their transactions; *dbgen.WarReads from one round trip's worth, which is how
// the war views read (wars.go). Both decide by the same functions.
type warReader interface {
	GetPlanByID(ctx context.Context, id int64) (dbgen.Plan, error)
	ListRankingsByGame(ctx context.Context, gameID int64) ([]dbgen.Ranking, error)
	ListActiveWarsByGame(ctx context.Context, gameID int64) ([]dbgen.War, error)
	ListWarParticipants(ctx context.Context, warID int64) ([]dbgen.WarParticipant, error)
	ListActiveWarParticipants(ctx context.Context, warID int64) ([]dbgen.WarParticipant, error)
	ListBattleCostsByPayerForRow(
		ctx context.Context, arg dbgen.ListBattleCostsByPayerForRowParams,
	) ([]dbgen.WarBattleCost, error)
	GetOpenPeaceProposal(ctx context.Context, warID int64) (dbgen.WarPeaceProposal, error)
	ListPeaceVotes(ctx context.Context, proposalID int64) ([]dbgen.WarPeaceVote, error)
	ListPeaceAnswers(ctx context.Context, proposalID int64) ([]dbgen.WarPeaceAnswer, error)
	ListRefusedPeaceProposersByGame(
		ctx context.Context,
		gameID int64,
	) ([]dbgen.ListRefusedPeaceProposersByGameRow, error)
}

// warPowerRanks returns a player_id → power rank map for the game. Empty rank
// slots (PlayerID == nil) are skipped. Used for reverse-power ordering.
func warPowerRanks(ctx context.Context, q warReader, gameID int64) (map[int64]int16, error) {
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

// warSnapshot captures what the cost-of-battle calculation needs for one war.
//
// A participant is in the war or not: a late joiner pays as they join
// (plan_make_war_join.go), so no one stands half in.
type warSnapshot struct {
	War         dbgen.War
	Active      []int64         // non-surrendered participants
	Sides       map[int64]int16 // participants → side (incl. surrendered)
	Surrendered map[int64]bool
}

func snapshotWar(ctx context.Context, q warReader, war dbgen.War) (warSnapshot, error) {
	parts, err := q.ListWarParticipants(ctx, war.ID)
	if err != nil {
		return warSnapshot{}, err
	}
	snap := warSnapshot{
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

// outstandingCostsForWar returns the unpaid (payer, opponent) pairs for this
// war on the given row, in reverse-power + ascending-opponent order.
//
// Returns no costs while the war hasn't actually begun: a Make War plan sits
// in the public record until its delay reveal closes (plan.row_number stays
// NULL), and the rules state cost of battle starts the row *after* the
// declaration scene resolves — i.e. only when row > plan.row_number.
func outstandingCostsForWar(
	ctx context.Context,
	q warReader,
	snap warSnapshot,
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

// outstandingCostsForWars aggregates outstanding costs on `row` across the
// game's active wars, which the caller has read (the row-state snapshot, the
// row-advance gate). The returned map is war_id → missing payments. With no wars
// it reads nothing — the common case on every row-state computation.
func outstandingCostsForWars(
	ctx context.Context,
	q warReader,
	gameID int64,
	wars []dbgen.War,
	row int16,
) (map[int64][]gamepkg.BattleCostKey, error) {
	if len(wars) == 0 {
		return map[int64][]gamepkg.BattleCostKey{}, nil
	}
	ranks, err := warPowerRanks(ctx, q, gameID)
	if err != nil {
		return nil, err
	}
	out := map[int64][]gamepkg.BattleCostKey{}
	for _, w := range wars {
		snap, err := snapshotWar(ctx, q, w)
		if err != nil {
			return nil, err
		}
		missing, err := outstandingCostsForWar(ctx, q, snap, ranks, row)
		if err != nil {
			return nil, err
		}
		if len(missing) > 0 {
			out[w.ID] = missing
		}
	}
	return out, nil
}

// battleCostWaitees names the players the cost-of-battle gate can act on: the
// OLDER war's turn only, whichever war that is. The game waits on one step at a
// time (RULINGS, Make War), so with two wars owing on the row the older one (the
// lowest war id) pays first and the younger waits, however many payers it has.
// `outstanding` is outstandingCostsForWars' war_id → missing-payments map.
//
// Within that war it is usually the next payer: payment runs in strict
// reverse-power order and mwPayBattleCostHandler takes a payment only from the
// front of the queue, so naming the others would notify players the server would
// answer "another participant must pay first".
//
// A war with an OPEN PEACE OFFER is waiting on the talks instead: offering peace IS the
// proposer's cost-of-battle choice for the row (see mwProposePeaceHandler), and nobody can
// pay while it stands. It names whoever the talks wait on (gamepkg.PeaceAwaited), and holds
// its own war's turn, so a younger war still waits behind it. Naming the payers there told
// the player with an offer to answer that the table was waiting on everyone but them.
func battleCostWaitees(
	ctx context.Context,
	q warReader,
	outstanding map[int64][]gamepkg.BattleCostKey,
) ([]int64, error) {
	if len(outstanding) == 0 {
		return nil, nil
	}
	warID := slices.Min(slices.Collect(maps.Keys(outstanding)))
	awaiting, open, err := warPeaceAwaitees(ctx, q, warID)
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

// earlierWarOwesCosts reports whether a war older than `war` still has costs of
// battle outstanding on `row`. The older war's turn comes first, so a payment or
// a peace offer in the younger war is refused until the older is paid
// (RULINGS, Make War: the cost of battle is paid one war at a time).
func earlierWarOwesCosts(
	ctx context.Context,
	q warReader,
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
	owed, err := outstandingCostsForWars(ctx, q, war.GameID, earlier, row)
	if err != nil {
		return false, err
	}
	return len(owed) > 0, nil
}

// warWaitsOnOlder reports whether `war` has a cost owed this row (owes) but must wait
// behind an older war that owes costs.
// A war with nothing owed waits on nobody.
func warWaitsOnOlder(ctx context.Context, q warReader, war dbgen.War, row int16, owes bool) (bool, error) {
	if war.Status != warStatusActive || !owes {
		return false, nil
	}
	return earlierWarOwesCosts(ctx, q, war, row)
}

// mwActiveInWar is the players still fighting the war.
func mwActiveInWar(ctx context.Context, q warReader, warID int64) ([]int64, error) {
	parts, err := q.ListActiveWarParticipants(ctx, warID)
	if err != nil {
		return nil, err
	}
	ids := make([]int64, len(parts))
	for i, p := range parts {
		ids[i] = p.PlayerID
	}
	return ids, nil
}

// peaceStanding is where an open offer's talks have got to: who is still fighting, who
// has answered the first offer and who has said yes to the offer that stands.
type peaceStanding struct {
	prop     dbgen.WarPeaceProposal
	active   []int64
	answers  []dbgen.WarPeaceAnswer
	answered map[int64]bool
	agreed   map[int64]bool
}

// awaited is who the talks wait on (gamepkg.PeaceAwaited, the one definition of it).
func (s peaceStanding) awaited() []int64 {
	return gamepkg.PeaceAwaited(s.prop.Step, s.active, s.prop.ProposerID, s.answered, s.agreed)
}

// alreadyAnswered reports whether the player has answered the first offer, and whether
// this answer is that one again. A yes vote with no answer row is an accept cast before
// answers were kept (migration 097).
func (s peaceStanding) alreadyAnswered(
	playerID int64, kind string, prices []gamepkg.PeacePrice,
) (same, answered bool, err error) {
	for _, a := range s.answers {
		if a.PlayerID != playerID {
			continue
		}
		if a.Kind != kind {
			return false, true, nil
		}
		if kind != gamepkg.PeaceAnswerChanges {
			return true, true, nil
		}
		own, err := mwDecodePrices(a.Prices)
		if err != nil {
			return false, true, err
		}
		return gamepkg.SamePrices(own, prices), true, nil
	}
	if s.agreed[playerID] {
		return kind == gamepkg.PeaceAnswerAccept, true, nil
	}
	return false, false, nil
}

// loadPeaceStanding reads the talks of an open offer.
func loadPeaceStanding(ctx context.Context, q warReader, prop dbgen.WarPeaceProposal) (peaceStanding, error) {
	s := peaceStanding{prop: prop, answered: map[int64]bool{}, agreed: map[int64]bool{}}
	var err error
	if s.active, err = mwActiveInWar(ctx, q, prop.WarID); err != nil {
		return s, err
	}
	votes, err := q.ListPeaceVotes(ctx, prop.ID)
	if err != nil {
		return s, err
	}
	if s.answers, err = q.ListPeaceAnswers(ctx, prop.ID); err != nil {
		return s, err
	}
	for _, v := range votes {
		if v.Accepted {
			s.agreed[v.PlayerID] = true
		}
	}
	for _, a := range s.answers {
		s.answered[a.PlayerID] = true
	}
	return s, nil
}

// warPeaceAwaitees returns who this war's open peace offer waits on, and whether an
// offer is open at all. No open offer is the common case, not an error.
func warPeaceAwaitees(ctx context.Context, q warReader, warID int64) ([]int64, bool, error) {
	prop, err := q.GetOpenPeaceProposal(ctx, warID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, nil
		}
		return nil, false, err
	}
	s, err := loadPeaceStanding(ctx, q, prop)
	if err != nil {
		return nil, false, err
	}
	return s.awaited(), true, nil
}

// mwPeaceBarred is who can't offer peace in this war again on the row being played: their
// offer there was refused or withdrawn on it (RULINGS, Make War, owner 2027-01-01).
func mwPeaceBarred(ctx context.Context, q warReader, gameID, warID int64) ([]int64, error) {
	refused, err := q.ListRefusedPeaceProposersByGame(ctx, gameID)
	if err != nil {
		return nil, err
	}
	barred := []int64{}
	for _, r := range refused {
		if r.WarID == warID {
			barred = append(barred, r.ProposerID)
		}
	}
	return barred, nil
}

// broadcastBattleCostsDue sends war.battle_cost_due for each active war on
// the game. Silent on DB errors — this is best-effort notification.
func broadcastBattleCostsDue(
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
	ranks, err := warPowerRanks(ctx, q, gameID)
	if err != nil {
		return
	}
	h, hasHub := manager.Get(gameID)
	if !hasHub {
		return
	}
	for _, w := range wars {
		snap, err := snapshotWar(ctx, q, w)
		if err != nil {
			continue
		}
		missing, err := outstandingCostsForWar(ctx, q, snap, ranks, row)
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
		h.SendEvent(ctx, model.EventWarBattleCostDue, model.WarBattleCostDuePayload{
			WarID: w.ID, RowNumber: row, Payers: payers,
		})
	}
}
