package dbgen

// warbatch.go — written by hand, not by sqlc, like rowstatebatch.go.
//
// Everything the war views read of one game, sent together in one round trip. Read one question at
// a time, the war list took 24 trips for one war and 56 for two, at about 25ms each in production,
// and a table waits for it at every payment of a war's cost of battle.
//
// The answers come through methods shaped like the generated queries they stand in for, so the war
// rules (handler/wars_costs.go) decide from either: a move reads through *Queries, inside
// its transaction and under its locks, and a view from here. Each method filters and orders as its
// query does, and TestWarReadsMatchTheGeneratedQueries holds them to it.

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// WarReads is one game's war tables, and what else the war views ask of the game (handler/wars.go).
type WarReads struct {
	Game     Game
	OpenRoll *DiceRoll           // nil: no open interactive roll
	Claims   []WarSurrenderClaim // every open claim in the game
	Listed   []War               // ListActiveOrClaimedWarsByGame: what the war list shows
	Active   []War               // ListActiveWarsByGame, taken from Listed
	Rankings []Ranking
	Players  []Player
	Assets   []Asset // not destroyed

	gameID       int64
	participants []WarParticipant
	costs        []WarBattleCost
	proposals    []WarPeaceProposal
	votes        []WarPeaceVote
	answers      []WarPeaceAnswer
	refused      []ListRefusedPeaceProposersByGameRow
	plans        []Plan
}

// WarReads loads the game's WarReads as one batch. The first statement that fails is the error
// returned, so a view answers it rather than a list with something missing.
func (q *Queries) WarReads(ctx context.Context, gameID int64) (*WarReads, error) {
	db, ok := q.db.(batcher)
	if !ok {
		return nil, ErrNoBatches
	}
	b, out := &pgx.Batch{}, &WarReads{gameID: gameID}
	var game *Game
	queueOne(b, &game, getGameByID, gameID)
	queueOne(b, &out.OpenRoll, getOpenRollByGame, gameID)
	// The list before the claims: a surrender landing between two statements must not leave a war
	// listed as ended for a claim these reads don't hold, which ListWars would take for one with
	// nothing left to show.
	queueMany(b, &out.Listed, pgx.RowToStructByName, listActiveOrClaimedWarsByGame, gameID)
	queueMany(b, &out.Claims, pgx.RowToStructByName, listOpenSurrenderClaimsByGame, gameID)
	queueMany(b, &out.participants, pgx.RowToStructByName, listWarParticipantsByGame, gameID)
	queueMany(b, &out.costs, pgx.RowToStructByName, listBattleCostsByGame, gameID)
	queueMany(b, &out.proposals, pgx.RowToStructByName, listOpenPeaceProposalsByGame, gameID)
	queueMany(b, &out.votes, pgx.RowToStructByName, listPeaceVotesByGame, gameID)
	queueMany(b, &out.answers, pgx.RowToStructByName, listPeaceAnswersByGame, gameID)
	queueMany(b, &out.refused, pgx.RowToStructByName, listRefusedPeaceProposersByGame, gameID)
	queueMany(b, &out.plans, pgx.RowToStructByName, listPlansByGame, gameID)
	queueMany(b, &out.Rankings, pgx.RowToStructByName, listRankingsByGame, gameID)
	queueMany(b, &out.Players, pgx.RowToStructByName, getPlayersByGame, gameID)
	queueMany(b, &out.Assets, pgx.RowToStructByName, listAssetsByGame, gameID)
	// Close reads every result into out, and must run whatever happened.
	if err := db.SendBatch(ctx, b).Close(); err != nil {
		return nil, err
	}
	if game == nil {
		return nil, fmt.Errorf("game %d: %w", gameID, pgx.ErrNoRows)
	}
	out.Game = *game
	// Every active war is listed, in the same order, so ListActiveWarsByGame needs no statement of
	// its own and the two cannot disagree.
	out.Active = keep(out.Listed, func(w War) bool { return w.Status == "active" })
	return out, nil
}

// errOtherGame guards the methods that name a game: these reads are one game's.
var errOtherGame = errors.New("dbgen: WarReads holds another game")

// keep is the rows that match, `[]` for none as the generated queries answer it.
func keep[T any](all []T, match func(T) bool) []T {
	out := []T{}
	for _, v := range all {
		if match(v) {
			out = append(out, v)
		}
	}
	return out
}

// GetPlanByID finds one of the game's plans.
func (r *WarReads) GetPlanByID(_ context.Context, id int64) (Plan, error) {
	for _, p := range r.plans {
		if p.ID == id {
			return p, nil
		}
	}
	return Plan{}, pgx.ErrNoRows
}

// ListRankingsByGame is the query of the same name.
func (r *WarReads) ListRankingsByGame(_ context.Context, gameID int64) ([]Ranking, error) {
	if gameID != r.gameID {
		return nil, errOtherGame
	}
	return r.Rankings, nil
}

// ListActiveWarsByGame is the query of the same name.
func (r *WarReads) ListActiveWarsByGame(_ context.Context, gameID int64) ([]War, error) {
	if gameID != r.gameID {
		return nil, errOtherGame
	}
	return r.Active, nil
}

// ListWarParticipants is the query of the same name.
func (r *WarReads) ListWarParticipants(_ context.Context, warID int64) ([]WarParticipant, error) {
	return keep(r.participants, func(p WarParticipant) bool { return p.WarID == warID }), nil
}

// ListActiveWarParticipants is the query of the same name.
func (r *WarReads) ListActiveWarParticipants(_ context.Context, warID int64) ([]WarParticipant, error) {
	return keep(r.participants, func(p WarParticipant) bool {
		return p.WarID == warID && p.SurrenderedAtRow == nil
	}), nil
}

// ListBattleCostsForRow is the query of the same name.
func (r *WarReads) ListBattleCostsForRow(_ context.Context, a ListBattleCostsForRowParams) ([]WarBattleCost, error) {
	return keep(r.costs, func(c WarBattleCost) bool {
		return c.WarID == a.WarID && c.RowNumber == a.RowNumber
	}), nil
}

// ListBattleCostsByPayerForRow is the query of the same name.
func (r *WarReads) ListBattleCostsByPayerForRow(
	_ context.Context, a ListBattleCostsByPayerForRowParams,
) ([]WarBattleCost, error) {
	return keep(r.costs, func(c WarBattleCost) bool {
		return c.WarID == a.WarID && c.RowNumber == a.RowNumber && c.PayerID == a.PayerID
	}), nil
}

// GetOpenPeaceProposal is the query of the same name: the newest open one.
func (r *WarReads) GetOpenPeaceProposal(_ context.Context, warID int64) (WarPeaceProposal, error) {
	for _, p := range r.proposals {
		if p.WarID == warID {
			return p, nil
		}
	}
	return WarPeaceProposal{}, pgx.ErrNoRows
}

// ListPeaceVotes is the query of the same name.
func (r *WarReads) ListPeaceVotes(_ context.Context, proposalID int64) ([]WarPeaceVote, error) {
	return keep(r.votes, func(v WarPeaceVote) bool { return v.ProposalID == proposalID }), nil
}

// ListPeaceAnswers is the query of the same name, for an offer that is open.
func (r *WarReads) ListPeaceAnswers(_ context.Context, proposalID int64) ([]WarPeaceAnswer, error) {
	return keep(r.answers, func(a WarPeaceAnswer) bool { return a.ProposalID == proposalID }), nil
}

// ListRefusedPeaceProposersByGame is the query of the same name.
func (r *WarReads) ListRefusedPeaceProposersByGame(
	_ context.Context, gameID int64,
) ([]ListRefusedPeaceProposersByGameRow, error) {
	if gameID != r.gameID {
		return nil, errOtherGame
	}
	return r.refused, nil
}

// ListOpenSurrenderClaimsByWar is the query of the same name.
func (r *WarReads) ListOpenSurrenderClaimsByWar(_ context.Context, warID int64) ([]WarSurrenderClaim, error) {
	return keep(r.Claims, func(c WarSurrenderClaim) bool { return c.WarID == warID }), nil
}
