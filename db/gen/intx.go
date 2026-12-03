package dbgen

// intx.go — written by hand, not by sqlc (sqlc generate leaves this file alone).
//
// Some code runs deep in a plan's resolution with only a *Queries in hand: no
// Store, so no deps.InTx. It still sometimes has to read, lock and write under one
// transaction (the festivity's hand-off when a nested duel resolves is the first).
// InTx lets it open one from a pool-backed Queries.

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// beginner is what both *pgxpool.Pool and pgx.Tx offer.
type beginner interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

// ErrNoTransactions is returned by InTx when the Queries' connection cannot begin one.
var ErrNoTransactions = errors.New("dbgen: this Queries' connection cannot begin a transaction")

// InTx runs fn in a transaction and commits iff fn returns nil, as db.Store.InTx
// does, but from a Queries. fn's *Queries is the transaction's.
//
// Meant for callers whose Queries is pool-backed. On a Queries that is already
// inside a transaction (WithTx) it begins a savepoint, not a transaction of its
// own: fn's locks and writes join the outer transaction and are only committed when
// it commits, so anything fn's caller announces "after commit" goes out before the
// outer one. Such a caller must hold its announcements until the outer commit.
func (q *Queries) InTx(ctx context.Context, fn func(*Queries) error) error {
	b, ok := q.db.(beginner)
	if !ok {
		return ErrNoTransactions
	}
	tx, err := b.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(q.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
