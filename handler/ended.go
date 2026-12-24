package handler

// ended.go — once a game has ended nothing in it changes (owner, 2026-12-24: RULINGS,
// Turns, scenes and the record). Chat stays open.
//
// A write that could otherwise still change a finished game runs in a transaction whose
// first lock is the game's row, FOR SHARE (lockGameForChange), and reads the phase under
// it. A note added to a card with a cap is the exception: its transaction already takes
// that row FOR NO KEY UPDATE (addMarginaliaUnderLock), and reads the phase there.
//
// The Make War moves close in the Shake-Up as well (warMovesClosed). join-war takes no lock on
// the game's row: its own window is shut outside the Main Event (mwJoinWindowOpen).
//
// The one transaction that ends a game, a Shake-Up commit, holds the game's row FOR NO
// KEY UPDATE from before its first effect (shakeUpCommitInTx). So it never overlaps a
// write that takes the lock above: that write is committed before the commit starts, or
// waits for it and reads 'ended'. A phase checked without the lock lets a write that was
// already waiting land in a finished game.
//
// Order: the game's row first, then any war, then the asset (lockOwnedAsset), then the write.
// Never take the SHARE lock after a war's or an asset's, nor in a transaction that will update
// the games row: two holders of SHARE that both go on to update it deadlock.

import (
	"context"
	"net/http"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// errGameEnded is what a change to a finished game is refused with.
var errGameEnded = httpErr(http.StatusConflict, "The game has ended, so nothing in it can change.")

// closedPhases is the phases a write is closed in, each with what it is refused with
// there. closed[phase] is nil in a phase the write is open in, and so in any phase left
// out: a missing entry, or an empty list, lets the write through without a word. Each
// write needs a test in every phase it is closed in.
type closedPhases map[model.GamePhase]error

// onceEnded closes a write in a finished game and nowhere else.
//
//nolint:exhaustive // a phase left out is one the write is open in
var onceEnded = closedPhases{model.PhaseEnded: errGameEnded}

// lockGameForChange takes the game's row FOR SHARE for the rest of the transaction
// (LockGameForChange) and returns the phase as it stands under it. Call it before the
// transaction locks or writes anything else.
func lockGameForChange(ctx context.Context, q *dbgen.Queries, gameID int64) (model.GamePhase, error) {
	phase, err := q.LockGameForChange(ctx, gameID)
	if err != nil {
		return "", failedErr(ctx, "could not check which phase the game is in", err)
	}
	return phase, nil
}

// holdGameOpen is lockGameForChange and the refusal, for a write with nothing to do
// between the two.
func holdGameOpen(ctx context.Context, q *dbgen.Queries, gameID int64, closed closedPhases) error {
	phase, err := lockGameForChange(ctx, q, gameID)
	if err != nil {
		return err
	}
	return closed[phase]
}

// lockOwnedAsset locks the asset and reads it again, refusing one that is no longer the
// player's. The route checked ownership before it queued for the game's row, and what it
// queued behind (a Shake-Up commit) may have given the asset to someone else.
func lockOwnedAsset(ctx context.Context, q *dbgen.Queries, assetID, playerID int64) (dbgen.Asset, error) {
	locked, err := q.LockAssetsByIDs(ctx, []int64{assetID})
	if err != nil {
		return dbgen.Asset{}, failedErr(ctx, "could not lock the asset", err)
	}
	if len(locked) != 1 {
		return dbgen.Asset{}, httpErr(http.StatusNotFound, "asset not found")
	}
	if locked[0].OwnerID != playerID {
		return dbgen.Asset{}, httpErr(http.StatusForbidden, "you do not own this asset")
	}
	return locked[0], nil
}
