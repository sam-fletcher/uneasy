package dbgen

// intx.go — written by hand, not by sqlc (sqlc generate leaves this file alone).
//
// Some code runs deep in a plan's resolution with only a *Queries in hand: no
// Store, so no deps.InTx. It still sometimes has to read, lock and write under one
// transaction (the festivity's hand-off when a nested duel resolves is the first).
// InTx lets it open one on whatever the Queries is connected to: a pool starts a
// real transaction; a Queries already inside one (WithTx) starts a savepoint, so
// the caller's locks and writes simply join the outer transaction.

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
