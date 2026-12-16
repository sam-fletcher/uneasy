package handler

// tx.go — the one way a handler opens a transaction that may announce anything.
//
// The effect helpers a route calls (break an asset, take one, post to the action
// log) write their rows and broadcast them in one function. Inside a transaction
// the broadcast would go out before the commit: if a later statement fails, or the
// commit does, other players' boards show a change that never happened (a torn
// note, a destroyed asset) until they reload.
//
// So InTx hands its callback deps whose Manager is held (hub.Held): every event
// sent through it waits, in order, and goes out once the transaction has committed,
// or is dropped when it rolls back. The callback cannot forget, because the held
// deps are the only ones it is given. What it must not do is reach past them for
// the outer deps.Manager (or deps itself): broadcast_after_commit_test.go fails the
// build when a transaction's callback does.
//
// Work after the commit (the route's own row-state broadcast, a focus pass) uses
// the outer deps as before. An InTx on tx (inside another) is a savepoint of the
// outer transaction (db.Store.InTx): its rows commit or roll back with the outer
// ones, it shares the outer connection and so the outer locks, and its events are
// held on the outer held Manager until the outermost commit.

import (
	"context"
	"sync/atomic"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/hub"
)

// InTx runs fn in one database transaction and commits iff fn returns nil. fn's tx
// is on the transaction's queries (tx.Q), and tx.Manager holds every event until
// the commit: they are sent, in the order they were made, once it has committed,
// and dropped if anything fails. It shadows the embedded db.Store.InTx, which
// knows nothing of the hub.
func (d *PlanDeps) InTx(ctx context.Context, fn func(tx *PlanDeps) error) error {
	held := d.Manager.Hold()
	// The callback below touches only the Store and the held Manager, never d (the
	// guard in broadcast_after_commit_test.go holds the mechanism to its own rule).
	store := d.Store
	err := store.InTx(ctx, func(q *dbgen.Queries) error {
		if err := fn(&PlanDeps{Store: store.WithQ(q), Manager: held.Manager()}); err != nil {
			return err
		}
		if fail := failTxAfterCallback.Load(); fail != nil {
			return (*fail)()
		}
		return nil
	})
	if err != nil {
		held.Discard()
		return err
	}
	held.Release(ctx)
	return nil
}

// failTxAfterCallback, when set (by a test only), runs after an InTx callback has
// succeeded and before the commit; an error it returns rolls the transaction back,
// as a later statement failing or the commit itself would. It lets a test drive a
// real route into a rollback after every one of its effects has run. Atomic, so a
// test setting it never races a request still finishing on another goroutine.
var failTxAfterCallback atomic.Pointer[func() error]

// inTx is PlanDeps.InTx for a handler that holds its Store and Manager apart.
func inTx(ctx context.Context, s *db.Store, m *hub.Manager, fn func(tx *PlanDeps) error) error {
	return (&PlanDeps{Store: s, Manager: m}).InTx(ctx, fn)
}
