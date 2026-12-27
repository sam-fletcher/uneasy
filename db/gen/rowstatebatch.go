package dbgen

// rowstatebatch.go — written by hand, not by sqlc (sqlc generate leaves this file alone).
//
// The row state's first reads, sent together in one round trip. Production pays
// about 25ms a trip, and inside a transaction (one connection) the only way to
// send eight reads at once is a pgx batch, which sqlc can't generate for eight
// different queries.
//
// It lives in this package so it can queue the SQL sqlc generated, by its
// constant, and scan by the models' `db` tags: no query or column list is copied.
// A query that gains a column its model lacks, or loses one, fails the read
// (RowToStructByName is strict), and TestRowStateReadsMatchTheGeneratedQueries
// holds the results to the generated methods'.

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// RowStateReads is what the row state's gates read first (handler/row_state.go).
type RowStateReads struct {
	OpenRoll             *DiceRoll // nil: no open interactive roll
	Claims               []WarSurrenderClaim
	Wars                 []War
	Plans                []Plan
	MissingMainCharacter []int64
	RecentResolved       *Plan // nil: no plan has resolved on the row
	RowScenes            []Scene
	DueArrivals          []LateArrival
}

// batcher is what both *pgxpool.Pool and pgx.Tx offer.
type batcher interface {
	SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults
}

// ErrNoBatches is returned when the Queries' connection cannot send a batch.
var ErrNoBatches = errors.New("dbgen: this Queries' connection cannot send a batch")

// RowStateReads runs the row state's first reads for a game on row as one batch:
// GetOpenRollByGame, ListOpenSurrenderClaimsByGame, ListActiveWarsByGame,
// ListPlansByGame, ListPlayersMissingMainCharacter,
// GetMostRecentResolvedPlanOnRow, ListScenesForRow and ListDueLateArrivals.
//
// On a transaction the batch runs on its connection, under whatever locks it
// holds, so it needs no second connection from the pool. The statements run in
// that order. The first one that fails is the error returned: Postgres skips the
// rest, and a transaction it was in is aborted, as it would be running them one at
// a time.
func (q *Queries) RowStateReads(ctx context.Context, gameID int64, row int16) (*RowStateReads, error) {
	db, ok := q.db.(batcher)
	if !ok {
		return nil, ErrNoBatches
	}
	b, out := &pgx.Batch{}, &RowStateReads{}
	queueOne(b, &out.OpenRoll, getOpenRollByGame, gameID)
	queueMany(b, &out.Claims, pgx.RowToStructByName, listOpenSurrenderClaimsByGame, gameID)
	queueMany(b, &out.Wars, pgx.RowToStructByName, listActiveWarsByGame, gameID)
	queueMany(b, &out.Plans, pgx.RowToStructByName, listPlansByGame, gameID)
	queueMany(b, &out.MissingMainCharacter, pgx.RowTo, listPlayersMissingMainCharacter, gameID)
	queueOne(b, &out.RecentResolved, getMostRecentResolvedPlanOnRow, gameID, &row)
	queueMany(b, &out.RowScenes, pgx.RowToStructByName, listScenesForRow, gameID, row)
	queueMany(b, &out.DueArrivals, pgx.RowToStructByName, listDueLateArrivals, gameID, row)
	// Close reads every result into out, and must run whatever happened.
	if err := db.SendBatch(ctx, b).Close(); err != nil {
		return nil, err
	}
	return out, nil
}

// queueMany queues a :many query, whose rows go to out.
func queueMany[T any](b *pgx.Batch, out *[]T, scan pgx.RowToFunc[T], sql string, args ...any) {
	b.Queue(sql, args...).Query(func(rows pgx.Rows) (err error) {
		*out, err = pgx.CollectRows(rows, scan)
		return err
	})
}

// queueOne queues a :one query. No row leaves out nil, and must not be returned
// from here: pgx stops reading the batch at the first error a result gives.
func queueOne[T any](b *pgx.Batch, out **T, sql string, args ...any) {
	b.Queue(sql, args...).Query(func(rows pgx.Rows) error {
		v, err := pgx.CollectOneRow(rows, pgx.RowToAddrOfStructByName[T])
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		*out = v
		return err
	})
}
