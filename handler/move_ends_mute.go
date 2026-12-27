package handler

// move_ends_mute.go — what a move does to its player's reminders. It ends its
// own table's mute and the one on every table (owner, 2026-12-25: DECISIONS
// "Quieter reminders"; handler/mute.go), and it is remembered, so that the next
// reminder check starts the player's wait afresh (ClearMovedWaits). Neither can
// rest on the check alone, which sees a move only as a wait that has gone: a
// turn taken and handed back between two checks keeps its row.
//
// So every write request carries an empty seat holder, the seat lookups fill it
// with the caller's player row, and once the handler has answered a move with a
// 2xx the move is noted in memory and the mute that row carries is ended, with
// the account's, which came with the request's session. A player with neither
// costs no statement: both reads were made anyway. A move with no seat (joining
// a table) does nothing here.
//
// Chat is not a move, except an in-character line in an open turn scene, which
// createPostOnce and CreatePlayerPost handle themselves.

import (
	"context"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"

	"uneasy/db"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
)

// endMuteTimeout bounds the one statement. It runs on a context of its own: the
// move may have used most of its request's deadline.
const endMuteTimeout = 5 * time.Second

// EndMuteOnMove notes a move of the caller's that lands at a table, and ends
// their mutes. The move's status is written by then, so a failure here is logged and
// never turns it into an error. A small answer is normally not flushed until
// this returns, though, so a muted player's move waits for this one statement,
// capped at endMuteTimeout.
func EndMuteOnMove(s *db.Store, manager *hub.Manager) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
				next.ServeHTTP(w, r)
				return
			}
			ctx, holder := appMiddleware.WithSeatHolder(r.Context())
			ww := chimiddleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(ww, r.WithContext(ctx))

			// 0 is a handler that wrote nothing, which answers 200.
			if status := ww.Status(); status != 0 && status/100 != 2 {
				return
			}
			route := chi.RouteContext(ctx).RoutePattern()
			if !isMoveRoute(r.Method, route) {
				return
			}
			seat, ok := holder.Seat()
			if !ok {
				if _, known := seatlessMoves[r.Method+" "+route]; !known {
					loggerFromContext(ctx).ErrorContext(ctx, "a move looked up no seat, so it ends no mute",
						"method", r.Method, "route", route)
				}
				return
			}
			now := time.Now()
			manager.NoteMoved(seat.ID, now)
			endCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), endMuteTimeout)
			defer cancel()
			if err := endMutesOnMove(endCtx, s.Q, &seat, now); err != nil {
				loggerFromContext(ctx).ErrorContext(endCtx, "could not end the mute after a move",
					"err", err, "method", r.Method, "route", route, "player_id", seat.ID)
			}
		})
	}
}
