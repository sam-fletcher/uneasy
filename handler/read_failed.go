package handler

// A read that fails is not a row that isn't there. Only pgx.ErrNoRows says "no
// such row": anything else answers 500, so the client can say something went
// wrong instead of acting as though there was nothing to find.

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

// readFailedMsg is what a player reads when a read failed: the client's own words
// for a 500 (messageForStatus, frontend/src/lib/api/client.ts). The error goes to
// the log, not to the player, since a connection error names the database.
const readFailedMsg = "The server had a problem. Try again in a moment."

// lookupStatus is the answer for a lookup that turned up no row it can use:
// status and msg when there is no such row (err is pgx.ErrNoRows, or nil for a
// row that isn't this caller's), and 500 when the read failed.
func lookupStatus(ctx context.Context, err error, status int, msg string) (int, string) {
	if err == nil || errors.Is(err, pgx.ErrNoRows) {
		return status, msg
	}
	logFailure(ctx, "read failed", err, "otherwise", msg)
	return http.StatusInternalServerError, readFailedMsg
}

// respondLookup writes lookupStatus's answer.
func respondLookup(ctx context.Context, w http.ResponseWriter, err error, status int, msg string) {
	status, msg = lookupStatus(ctx, err, status, msg)
	respondErr(w, status, msg)
}

// lookupErr is lookupStatus for code that returns its answer, inside InTx.
func lookupErr(ctx context.Context, err error, status int, msg string) error {
	return httpErr(lookupStatus(ctx, err, status, msg))
}

// respondReadFailed answers 500 to a read with no "no such row" of its own: a
// list, a count, or a lookup whose empty answer is part of the answer. `what` is
// for the log, since a connection error doesn't say which read it was.
func respondReadFailed(ctx context.Context, w http.ResponseWriter, what string, err error) {
	logFailure(ctx, "read failed", err, "reading", what)
	respondErr(w, http.StatusInternalServerError, readFailedMsg)
}
