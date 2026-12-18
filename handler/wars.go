package handler

// handler/wars.go — read-side endpoints exposing war state to the UI.
//
// The Make War flow stores its state across several tables (wars,
// war_participants, war_battle_costs, war_peace_proposals, war_peace_votes,
// war_surrender_claims) plus computed derivations (outstanding cost-of-battle
// for the current row, ordered by reverse power). Mutations broadcast WS
// events but the panel needs an authoritative snapshot, hence these GETs.
//
//	GET /api/plans/:planId/war-state   — one war's state (for MakeWarPanel)
//	GET /api/tables/:id/wars           — every active war in the game (for the
//	                                     turn-indicator gate)

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// War status values stored in wars.status.
const (
	warStatusActive = "active"
)

type warParticipantInfo struct {
	PlayerID         int64  `json:"player_id"`
	Side             int16  `json:"side"`
	JoinedAtRow      int16  `json:"joined_at_row"`
	SurrenderedAtRow *int16 `json:"surrendered_at_row"`
}

type warBattleCostInfo struct {
	ID          int64  `json:"id"`
	RowNumber   int16  `json:"row_number"`
	PayerID     int64  `json:"payer_id"`
	OpponentID  int64  `json:"opponent_id"`
	Choice      string `json:"choice"`
	AssetID1    *int64 `json:"asset_id_1"`
	AssetID2    *int64 `json:"asset_id_2"`
	Surrendered bool   `json:"surrendered"`
	IsEntry     bool   `json:"is_entry"`
}

type warOutstandingCost struct {
	PayerID    int64 `json:"payer_id"`
	OpponentID int64 `json:"opponent_id"`
}

type peaceVoteInfo struct {
	PlayerID int64 `json:"player_id"`
	Accepted bool  `json:"accepted"`
}

type peaceProposalInfo struct {
	ID         int64           `json:"id"`
	ProposerID int64           `json:"proposer_id"`
	Terms      string          `json:"terms"`
	Status     string          `json:"status"`
	Votes      []peaceVoteInfo `json:"votes"`
	Awaiting   []int64         `json:"awaiting"`
}

type surrenderClaimInfo struct {
	ID            int64 `json:"id"`
	SurrenderedID int64 `json:"surrendered_id"`
	ClaimantID    int64 `json:"claimant_id"`
}

// WarStateResponse is the JSON shape returned by GET /plans/:id/war-state.
// All sub-fields are derived from the war's row in `wars` plus the related
// tables; nothing here lives in plan.resolution_data.
type WarStateResponse struct {
	WarID            int64                `json:"war_id"`
	OriginPlanID     int64                `json:"origin_plan_id"`
	Status           string               `json:"status"`
	StartedAtRow     int16                `json:"started_at_row"`
	EndedAtRow       *int16               `json:"ended_at_row"`
	EndReason        *string              `json:"end_reason"`
	CurrentRow       int16                `json:"current_row"`
	Participants     []warParticipantInfo `json:"participants"`
	BattleCosts      []warBattleCostInfo  `json:"battle_costs"`
	OutstandingCosts []warOutstandingCost `json:"outstanding_costs"`
	// WaitsOnOlderWar is true while this war owes costs this row but an older war
	// still owes its own: the older war pays first, so nobody in this one is owed
	// a payment or a peace proposal yet (mwEarlierWarOwesCosts).
	WaitsOnOlderWar bool                 `json:"waits_on_older_war"`
	OpenProposal    *peaceProposalInfo   `json:"open_proposal"`
	OpenClaims      []surrenderClaimInfo `json:"open_claims"`
	// JoinOpen is whether a player outside a war under way can join it right
	// now: the table is at the cost of battle and this war's cost is being paid
	// this row (an open peace proposal included). The join handler refuses
	// otherwise, off the same function (mwJoinWindowOpen).
	JoinOpen bool `json:"join_open"`
	// ShortToJoin is who outside the war can't join which side for lack of assets.
	ShortToJoin []warShortToJoin `json:"short_to_join"`
	// NextJoinRow is the row whose cost of battle they can next join in, for the
	// line that says when. Null when the record has no such row left.
	NextJoinRow *int16 `json:"next_join_row"`
}

// warShortToJoin is a player outside a war who owns too few assets to join that side.
type warShortToJoin struct {
	PlayerID int64  `json:"player_id"`
	Side     int16  `json:"side"`
	Reason   string `json:"reason"` // the join's refusal, word for word
}

// warRoster is the game's seats and how many live assets each owns, read once however
// many wars a request describes. The zero value reads on first use.
type warRoster struct {
	players []dbgen.Player
	live    map[int64]int
}

func (ro *warRoster) load(ctx context.Context, q *dbgen.Queries, gameID int64) error {
	if ro.live != nil {
		return nil
	}
	players, err := q.GetPlayersByGame(ctx, gameID)
	if err != nil {
		return err
	}
	assets, err := q.ListAssetsByGame(ctx, gameID)
	if err != nil {
		return err
	}
	ro.players, ro.live = players, map[int64]int{}
	for _, a := range assets {
		ro.live[a.OwnerID]++
	}
	return nil
}

// mwShortToJoin lists each (outsider, side) the join would refuse whatever they paid: fewer
// live assets than the side has opponents (RULINGS, Make War, owner 2026-12-17).
func mwShortToJoin(
	ctx context.Context, q *dbgen.Queries, war dbgen.War, snap mwWarSnapshot, roster *warRoster,
) ([]warShortToJoin, error) {
	out := []warShortToJoin{} // JSON [], not null
	if war.Status != warStatusActive {
		return out, nil
	}
	if err := roster.load(ctx, q, war.GameID); err != nil {
		return nil, err
	}
	for _, p := range roster.players {
		if _, in := snap.Sides[p.ID]; in {
			continue
		}
		for _, side := range []int16{gamepkg.WarSideDeclarer, gamepkg.WarSideEnemy} {
			if roster.live[p.ID] < len(mwJoinOpponentIDs(snap, p.ID, side)) {
				out = append(out, warShortToJoin{PlayerID: p.ID, Side: side, Reason: msgTooFewAssetsToJoin})
			}
		}
	}
	return out, nil
}

// warOpenClaimInfos is the wire form of a war's open surrender claims.
func warOpenClaimInfos(ctx context.Context, q *dbgen.Queries, warID int64) ([]surrenderClaimInfo, error) {
	openClaims, err := q.ListOpenSurrenderClaimsByWar(ctx, warID)
	if err != nil {
		return nil, err
	}
	claimInfos := make([]surrenderClaimInfo, 0, len(openClaims))
	for _, c := range openClaims {
		claimInfos = append(claimInfos, surrenderClaimInfo{
			ID: c.ID, SurrenderedID: c.SurrenderedID, ClaimantID: c.ClaimantID,
		})
	}
	return claimInfos, nil
}

// warOutstandingCostInfos is the wire form of a war's unpaid (payer, opponent) pairs.
func warOutstandingCostInfos(missing []gamepkg.BattleCostKey) []warOutstandingCost {
	out := make([]warOutstandingCost, 0, len(missing))
	for _, k := range missing {
		out = append(out, warOutstandingCost{PayerID: k.PayerID, OpponentID: k.OpponentID})
	}
	return out
}

// GetWarState handles GET /api/plans/:planId/war-state. Any player at the
// table may read it (war state is public to the table, like the plan itself).
func GetWarState(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		plan, _, ok := requirePlanAccess(w, r, s.Q)
		if !ok {
			return
		}
		if !requirePlanType(w, plan, model.PlanMakeWar) {
			return
		}
		ctx := r.Context()
		war, err := s.Q.GetWarByOriginPlan(ctx, plan.ID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				respondErr(w, http.StatusNotFound, "no war exists yet for this plan")
			} else {
				respondInternalErr(w, r, "could not load war", err)
			}
			return
		}
		resp, err := buildWarState(ctx, s.Q, war, &warRoster{})
		if err != nil {
			respondInternalErr(w, r, "could not build war state", err)
			return
		}
		respond(w, http.StatusOK, resp)
	}
}

// ListWars handles GET /api/tables/:id/wars. Returns every active war in the
// game (so the turn indicator can flag rows blocked on outstanding costs and
// surface a multi-war side panel later if desired), plus any ENDED war that
// still has an open surrender claim.
//
// The second group exists because a surrender that empties a side ends the war
// in the same call that opens the claims, and open claims keep the row blocked
// (await_surrender_claim). Without the ended war in this list the claimant's
// client has no war to render the seize form from.
func ListWars(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, _, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()
		// One query, not "active" then "ended with claims": see the query's
		// comment for the duplicate-war race the two-step read had.
		wars, err := s.Q.ListActiveOrClaimedWarsByGame(ctx, gameID)
		if err != nil {
			respondInternalErr(w, r, "could not load wars", err)
			return
		}
		out := make([]WarStateResponse, 0, len(wars))
		var roster warRoster
		for _, war := range wars {
			ws, err := buildWarState(ctx, s.Q, war, &roster)
			if err != nil {
				respondInternalErr(w, r, "could not build war state", err)
				return
			}
			// The list read and the claims read are two statements: an ended war
			// whose last claim was taken in between has nothing to show.
			if war.Status != warStatusActive && len(ws.OpenClaims) == 0 {
				continue
			}
			out = append(out, ws)
		}
		respond(w, http.StatusOK, map[string]any{"wars": out})
	}
}

// buildWarState computes the per-war snapshot used by both endpoints. Includes
// outstanding cost-of-battle pairs for the *current* row (in reverse-power
// order — first entry is whose turn it is to pay), plus any open peace
// proposal with a tally of accept-votes and the list of participants the
// proposal is still waiting on.
//
//nolint:funlen // war state assembler — many fields
func buildWarState(
	ctx context.Context,
	q *dbgen.Queries,
	war dbgen.War,
	roster *warRoster,
) (WarStateResponse, error) {
	game, err := q.GetGameByID(ctx, war.GameID)
	if err != nil {
		return WarStateResponse{}, err
	}
	parts, err := q.ListWarParticipants(ctx, war.ID)
	if err != nil {
		return WarStateResponse{}, err
	}
	pinfo := make([]warParticipantInfo, 0, len(parts))
	for _, p := range parts {
		pinfo = append(pinfo, warParticipantInfo{
			PlayerID:         p.PlayerID,
			Side:             p.Side,
			JoinedAtRow:      p.JoinedAtRow,
			SurrenderedAtRow: p.SurrenderedAtRow,
		})
	}

	costs, err := q.ListBattleCostsForRow(ctx, dbgen.ListBattleCostsForRowParams{
		WarID: war.ID, RowNumber: game.CurrentRow,
	})
	if err != nil {
		return WarStateResponse{}, err
	}
	binfo := make([]warBattleCostInfo, 0, len(costs))
	for _, c := range costs {
		binfo = append(binfo, warBattleCostInfo{
			ID:          c.ID,
			RowNumber:   c.RowNumber,
			PayerID:     c.PayerID,
			OpponentID:  c.OpponentID,
			Choice:      c.Choice,
			AssetID1:    c.AssetID1,
			AssetID2:    c.AssetID2,
			Surrendered: c.Surrendered,
			IsEntry:     c.IsEntry,
		})
	}

	snap, err := mwSnapshotWar(ctx, q, war)
	if err != nil {
		return WarStateResponse{}, err
	}
	ranks, err := mwPowerRanks(ctx, q, war.GameID)
	if err != nil {
		return WarStateResponse{}, err
	}
	missing, err := mwOutstandingCostsForWar(ctx, q, snap, ranks, game.CurrentRow)
	if err != nil {
		return WarStateResponse{}, err
	}
	outCosts := warOutstandingCostInfos(missing)

	var openProposal *peaceProposalInfo
	prop, err := q.GetOpenPeaceProposal(ctx, war.ID)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		// No open proposal, which is a common state. Not an error.
		openProposal = nil
	case err != nil:
		return WarStateResponse{}, err
	default:
		votes, errVotes := q.ListPeaceVotes(ctx, prop.ID)
		if errVotes != nil {
			return WarStateResponse{}, errVotes
		}
		voteInfos := make([]peaceVoteInfo, 0, len(votes))
		acceptedSet := map[int64]bool{}
		for _, v := range votes {
			voteInfos = append(voteInfos, peaceVoteInfo{PlayerID: v.PlayerID, Accepted: v.Accepted})
			if v.Accepted {
				acceptedSet[v.PlayerID] = true
			}
		}
		// "Awaiting" = active full participants who haven't voted accept yet.
		// Surrendered participants don't vote. The row-state gate names the
		// same set through gamepkg.PeaceAwaiting (mwBattleCostWaitees), so the
		// panel and the Waiting On bar cannot disagree about who is owed.
		activeIDs := make([]int64, 0, len(parts))
		for _, p := range parts {
			if p.SurrenderedAtRow == nil {
				activeIDs = append(activeIDs, p.PlayerID)
			}
		}
		awaiting := gamepkg.PeaceAwaiting(activeIDs, acceptedSet)
		if awaiting == nil {
			awaiting = []int64{} // JSON [], not null
		}
		openProposal = &peaceProposalInfo{
			ID:         prop.ID,
			ProposerID: prop.ProposerID,
			Terms:      prop.Terms,
			Status:     prop.Status,
			Votes:      voteInfos,
			Awaiting:   awaiting,
		}
	}

	// A war with costs owed, or a proposal left open, waits behind an older war that owes.
	waitsOnOlder, err := mwWaitsOnOlderWar(ctx, q, war, game.CurrentRow, len(missing) > 0 || openProposal != nil)
	if err != nil {
		return WarStateResponse{}, err
	}

	claimInfos, err := warOpenClaimInfos(ctx, q, war.ID)
	if err != nil {
		return WarStateResponse{}, err
	}

	// Can a player outside join this war now? The join handler asks the same function.
	joinOpen := false
	if war.Status == warStatusActive {
		if joinOpen, err = mwJoinWindowOpen(ctx, q, game, missing); err != nil {
			return WarStateResponse{}, err
		}
	}
	shortToJoin, err := mwShortToJoin(ctx, q, war, snap, roster)
	if err != nil {
		return WarStateResponse{}, err
	}

	var nextJoinRow *int16
	switch {
	case war.Status == warStatusActive && len(missing) > 0 && !joinOpen:
		// The cost is still being paid but something else comes first in the row, so
		// the window is this row's, shut for the moment: the current row.
		row := game.CurrentRow
		nextJoinRow = &row
	default:
		if plan, pErr := q.GetPlanByID(ctx, war.OriginPlanID); pErr == nil {
			if row, ok := mwNextJoinRow(&plan, game); ok {
				nextJoinRow = &row
			}
		}
	}

	return WarStateResponse{
		WarID:            war.ID,
		OriginPlanID:     war.OriginPlanID,
		Status:           war.Status,
		StartedAtRow:     war.StartedAtRow,
		EndedAtRow:       war.EndedAtRow,
		EndReason:        war.EndReason,
		CurrentRow:       game.CurrentRow,
		Participants:     pinfo,
		BattleCosts:      binfo,
		OutstandingCosts: outCosts,
		WaitsOnOlderWar:  waitsOnOlder,
		OpenProposal:     openProposal,
		OpenClaims:       claimInfos,
		JoinOpen:         joinOpen,
		ShortToJoin:      shortToJoin,
		NextJoinRow:      nextJoinRow,
	}, nil
}
