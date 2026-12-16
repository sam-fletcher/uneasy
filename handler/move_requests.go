package handler

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	dbgen "uneasy/db/gen"
)

// move_requests.go — a move the player sends twice lands once.
//
// A move runs to its end when the player's connection drops (MovesOutliveTheConnection), so a
// player who sees an error and taps again would send a second copy of a move whose first copy
// landed. The page sends an Idempotency-Key header: a uuid made at the first try of an unsent
// draft and kept for it (frontend lib/savedText's sendKey). A route that opts in claims the key
// in its transaction before it counts, checks or writes anything of the move's own (claimMove;
// on the capped marginalia path that is after the game lock and the asset read):
//
//   - the key is free: this copy is the move, and records its row (recordMove) before the commit.
//   - the key is taken: the insert waited for the first copy's transaction (the primary key
//     does that, whether the first copy has finished or is still running), so the first copy's
//     row is committed. The route answers with that row and does nothing else: no broadcast,
//     no log line, no news, no notification. Those are the first copy's, made once.
//   - the first copy failed: its claim rolled back with its work, and this copy runs fresh.
//
// A request with no key (an old tab, a client that doesn't send one) is as it was: no guard.
// The key is the player's own (the primary key starts with their id), so a repeat can only
// find a row its own player made, and the route's own checks (owner of the asset, member of
// the game) run before any of this.
//
// The route decides what a repeat of a row that has changed since answers: the row as it stands
// (a torn or edited marginalia is torn or edited), never a second insert.

const idempotencyKeyHeader = "Idempotency-Key"

// moveKind names the table a claim's row_id points into.
const (
	moveKindMarginalia = "marginalia"
	moveKindSecret     = "secret"
	moveKindPost       = "post"
)

// moveKey reads the request's Idempotency-Key. A nil key and true is a request with none.
// A malformed one is answered 400 (false): a client that sends a key it can't make well
// would otherwise be unguarded without knowing.
func moveKey(w http.ResponseWriter, r *http.Request) (*pgtype.UUID, bool) {
	raw := r.Header.Get(idempotencyKeyHeader)
	if raw == "" {
		return nil, true
	}
	var key pgtype.UUID
	if err := key.Scan(raw); err != nil || !key.Valid {
		respondErr(w, http.StatusBadRequest, "invalid "+idempotencyKeyHeader)
		return nil, false
	}
	return &key, true
}

// claimMove opens a keyed move's transaction, after any lock the route takes and before it
// counts, checks or writes anything of the move's own. It returns the id of the
// row the first copy made and true when this copy is a repeat, and the route must answer with
// that row and stop. With no key it claims nothing and the move goes ahead.
func claimMove(
	ctx context.Context, q *dbgen.Queries, playerID int64, key *pgtype.UUID, kind string,
) (rowID int64, repeat bool, err error) {
	if key == nil {
		return 0, false, nil
	}
	claimed, err := q.ClaimMoveRequest(ctx, dbgen.ClaimMoveRequestParams{
		PlayerID: playerID, RequestID: *key, Kind: kind,
	})
	if err != nil {
		return 0, false, fmt.Errorf("could not claim the request: %w", err)
	}
	if claimed == 1 {
		return 0, false, nil
	}
	got, err := q.GetMoveRequest(ctx, dbgen.GetMoveRequestParams{PlayerID: playerID, RequestID: *key})
	if err != nil {
		// The claim that held the id is gone again: only a rollback could do that, and then
		// the insert above would have succeeded. So this is a database fault, not a repeat.
		return 0, false, fmt.Errorf("could not read the claim: %w", err)
	}
	if got.Kind != kind {
		return 0, false, httpErr(http.StatusConflict, "That request was already used for something else.")
	}
	if got.RowID == nil {
		// recordMove runs in the claiming transaction, so a committed claim has its row.
		return 0, false, errors.New("a committed claim has no row")
	}
	return *got.RowID, true, nil
}

// recordMove says which row the claimed move made. Call it in the same transaction as the
// insert, so a claim that is visible always has its row.
func recordMove(ctx context.Context, q *dbgen.Queries, playerID int64, key *pgtype.UUID, rowID int64) error {
	if key == nil {
		return nil
	}
	if err := q.SetMoveRequestRow(ctx, dbgen.SetMoveRequestRowParams{
		PlayerID: playerID, RequestID: *key, RowID: &rowID,
	}); err != nil {
		return fmt.Errorf("could not record the request: %w", err)
	}
	return nil
}

// repeatedRow is the error for a claim whose row is not there: rows these routes make are never
// deleted, so it is a fault, said as one.
func repeatedRow(what string, err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("the %s a repeated request made is gone: %w", what, err)
	}
	return fmt.Errorf("could not read the %s a repeated request made: %w", what, err)
}
