package dbgen

// eligibilitybatch.go — written by hand, not by sqlc, like rowstatebatch.go.

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// EligibilityReads is what "which plans may this player prepare?" is worked out from
// (planEligibilityFor in handler/plans.go). loadEligibilityBoard (handler/eligibility.go)
// reads the same tokens, rankings and plans for a prepare: an input added to the board
// goes in both.
type EligibilityReads struct {
	PeerCount int64
	Tokens    []PlanToken
	Rankings  []Ranking
	Plans     []Plan
}

// EligibilityReads runs CountPeerAssets for the player, and ListPlanTokensByGame,
// ListRankingsByGame and ListPlansByGame, as one batch: one round trip on one
// connection. They go out inside GET /state and as a row state is sent, and a state load
// holds itself to a few connections at once so that one table's can't take the whole pool.
func (q *Queries) EligibilityReads(ctx context.Context, gameID, playerID int64) (*EligibilityReads, error) {
	db, ok := q.db.(batcher)
	if !ok {
		return nil, ErrNoBatches
	}
	b, out := &pgx.Batch{}, &EligibilityReads{}
	b.Queue(countPeerAssets, gameID, playerID).QueryRow(func(row pgx.Row) error {
		return row.Scan(&out.PeerCount)
	})
	queueMany(b, &out.Tokens, pgx.RowToStructByName, listPlanTokensByGame, gameID)
	queueMany(b, &out.Rankings, pgx.RowToStructByName, listRankingsByGame, gameID)
	queueMany(b, &out.Plans, pgx.RowToStructByName, listPlansByGame, gameID)
	// Close reads every result into out, and must run whatever happened.
	if err := db.SendBatch(ctx, b).Close(); err != nil {
		return nil, err
	}
	return out, nil
}
