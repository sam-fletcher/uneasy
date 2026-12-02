package dbgen

// in_tx.go — hand-written, not sqlc output (sqlc writes its own files and leaves this one).

import "github.com/jackc/pgx/v5"

// InTx reports whether these queries run inside a transaction (they came from WithTx).
// A caller that sends something to clients as a side effect must not do it from inside
// one: the transaction may still roll back, and the clients would keep what never
// happened (mwPostWaiver).
func (q *Queries) InTx() bool {
	_, ok := q.db.(pgx.Tx)
	return ok
}
