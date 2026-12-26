// Package middleware contains HTTP middleware for the Uneasy server.
package middleware

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	dbgen "uneasy/db/gen"
)

type contextKey string

const (
	accountKey    contextKey = "account"
	sessionErrKey contextKey = "session-error"
)

// Account is the request-scoped view of the logged-in account, hydrated
// from the sessions+accounts join.
type Account struct {
	ID       int64
	Username string
	Email    *string
	// NotificationsOn is false only for an account that switched its reminders
	// and pings off, while there was one switch for them all, and has not turned
	// a device on since. Saving a device sets it true and nothing sets it false.
	NotificationsOn bool
	// MutedUntil is the mute on every table (handler/mute.go), as it was when the
	// request came in. It may be over.
	MutedUntil pgtype.Timestamptz
	// TimeZone is the IANA zone the table page last reported; nil until it has.
	TimeZone *string
	// HasPassword is false for an account made with a passkey and no password
	// (migration 067). Profile shows "Not set", and the last passkey of such an
	// account can't be removed.
	HasPassword bool
}

// sessionTouchInterval is how stale last_seen may get before EnsureSession
// writes it back.
//
// last_seen has exactly one consumer: the 365-day session expiry, enforced by
// GetSessionWithAccount's WHERE clause and swept by DeleteExpiredSessions.
// Nothing renders it and nothing else reads it — presence is tracked
// separately, in the hub. So bumping it on every single authenticated request
// bought no accuracy that anything could observe, while costing a synchronous
// Postgres WRITE on every request, including reads. An hour of slack against a
// 365-day window is immaterial to the expiry, and drops those writes by
// something like three orders of magnitude on an active table — which matters
// twice over on a serverless database billed by compute time.
const sessionTouchInterval = time.Hour

// SessionCookie is the name of the cookie carrying the session token. The
// static-file server also reads it (cmd/server) to decide whether a page load
// is a signed-in player's and worth waking the database for.
const SessionCookie = "player_token"

// EnsureSession reads the SessionCookie cookie on every request. If a valid
// session exists, the associated account is stored in the request context
// and last_seen is bumped (at most once per sessionTouchInterval). Never
// rejects requests, so a public route answers even when the database doesn't:
// handlers gate access themselves (handler's requireAccount), and a session that
// couldn't be read is kept for them in SessionErr.
func EnsureSession(q *dbgen.Queries) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			cookie, err := r.Cookie(SessionCookie)
			if err != nil {
				next.ServeHTTP(w, r)
				return
			}

			ctx := r.Context()
			row, err := q.GetSessionWithAccount(ctx, cookie.Value)
			switch {
			case err == nil:
				// GetSessionWithAccount already returned last_seen, so the
				// staleness check needs no extra round trip. A zero/invalid
				// timestamp reads as infinitely stale and writes, which is the
				// safe direction: worst case we do what the old code always did.
				if !row.LastSeen.Valid || time.Since(row.LastSeen.Time) > sessionTouchInterval {
					_ = q.TouchSession(ctx, cookie.Value)
				}
				ctx = context.WithValue(ctx, accountKey, &Account{
					ID:              row.AID,
					Username:        row.Username,
					Email:           row.Email,
					NotificationsOn: row.NotificationsOn,
					MutedUntil:      row.MutedUntil,
					TimeZone:        row.TimeZone,
					HasPassword:     row.PasswordHash != nil,
				})
			case !errors.Is(err, pgx.ErrNoRows):
				// Not "no such session": the player may well be signed in.
				ctx = context.WithValue(ctx, sessionErrKey, err)
			}

			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// AccountFromContext returns the logged-in account, or nil.
func AccountFromContext(ctx context.Context) *Account {
	v, _ := ctx.Value(accountKey).(*Account)
	return v
}

// SessionErr returns why EnsureSession couldn't read the request's session. It
// is nil when the read worked, including when it found no session.
func SessionErr(ctx context.Context) error {
	err, _ := ctx.Value(sessionErrKey).(error)
	return err
}

// LoadPlayer returns the player row for the given account at the given game.
// The error is pgx.ErrNoRows when the account is not seated at that table.
func LoadPlayer(ctx context.Context, q *dbgen.Queries, accountID, gameID int64) (*dbgen.Player, error) {
	p, err := q.GetPlayerByAccountAndGame(ctx, dbgen.GetPlayerByAccountAndGameParams{
		AccountID: accountID,
		GameID:    gameID,
	})
	if err != nil {
		return nil, err
	}
	NoteSeat(ctx, &p)
	return &p, nil
}

// RawTokenFromRequest extracts the raw cookie value from the request.
func RawTokenFromRequest(r *http.Request) string {
	cookie, err := r.Cookie(SessionCookie)
	if err != nil {
		return ""
	}
	return cookie.Value
}
