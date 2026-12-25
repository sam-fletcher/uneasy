package middleware

// seat.go — the seat a request's caller was looked up at. Most write routes name
// a plan, a roll or an asset rather than a table, so a middleware that needs to
// know which table a move was made at leaves an empty holder on the request and
// the seat lookups fill it (handler's EndMuteOnMove).

import (
	"context"

	dbgen "uneasy/db/gen"
)

type seatKey struct{}

// SeatHolder holds the caller's seat, once a lookup has read it. It belongs to
// one request, which looks its seats up one at a time.
type SeatHolder struct {
	seat   dbgen.Player
	filled bool
}

// Seat is the player row that was looked up, and whether one was.
func (h *SeatHolder) Seat() (dbgen.Player, bool) {
	return h.seat, h.filled
}

// WithSeatHolder returns ctx carrying a holder for NoteSeat to fill: the one it
// already carries, or a new one.
func WithSeatHolder(ctx context.Context) (context.Context, *SeatHolder) {
	if h, ok := ctx.Value(seatKey{}).(*SeatHolder); ok {
		return ctx, h
	}
	h := &SeatHolder{}
	return context.WithValue(ctx, seatKey{}, h), h
}

// NoteSeat records the caller's seat on the request's holder. A request without
// one (a read, the WebSocket) records nothing. It is called by LoadPlayer and
// parseGamePlayerGame, and every move route but POST /api/tables/join looks its
// caller's seat up through one of them.
func NoteSeat(ctx context.Context, seat *dbgen.Player) {
	if h, ok := ctx.Value(seatKey{}).(*SeatHolder); ok {
		h.seat, h.filled = *seat, true
	}
}
