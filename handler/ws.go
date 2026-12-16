package handler

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"

	"uneasy/db"
	"uneasy/hub"
	"uneasy/model"
)

// broadcastEvent sends an event to all subscribers of gameID, if a hub exists
// for it. Replaces the repetitive `if h, ok := manager.Get(gameID); ok { ... }`
// pattern at every broadcast site.
func broadcastEvent(ctx context.Context, manager *hub.Manager, gameID int64, eventType string, payload any) {
	if h, ok := manager.Get(gameID); ok {
		h.SendEvent(ctx, eventType, payload)
	}
}

// WebSocket handles GET /api/tables/{id}/ws.
//
// Upgrades to a WebSocket connection for the given table. The caller must:
//   - Have a valid session cookie
//   - Be a member of the table
//
// Once connected, the client receives:
//   - An immediate presence.snapshot showing all online members
//   - scene_post.created events as others post
//   - typing.update events as others type
//
// The client can send:
//   - {"type": "typing.start"} — throttle to once per 2–3 seconds. Optional
//     "payload": {"speaking_as_asset_id": N} names the peer being written as;
//     typing.update relays it back unchecked (display-only).
//   - {"type": "typing.stop"}
//
// originPatterns restricts which Origin headers may complete the WebSocket
// handshake (see coder/websocket's OriginPatterns). main.go passes the
// PUBLIC_ORIGIN host when set, or "*" in dev (localhost-only, so any origin
// is fine).
func WebSocket(s *db.Store, manager *hub.Manager, originPatterns []string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
		if err != nil {
			http.Error(w, "invalid table id", http.StatusBadRequest)
			return
		}

		player, ok := requirePlayerInGame(w, r, s.Q, gameID)
		if !ok {
			return
		}

		conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
			OriginPatterns: originPatterns,
		})
		if err != nil {
			return
		}

		// A hub shuts down when its last client leaves, so GetOrCreate can
		// hand back a hub that died between the lookup and our Register.
		// Register reports that; retry with a fresh hub until one takes us.
		var client *hub.Client
		for {
			h := manager.GetOrCreate(gameID)
			client = hub.NewClient(h, conn, *player, slog.Default())
			// A page that asks gets a move's messages as one frame; an old tab, which doesn't,
			// gets the same ones back to back (hub/outbox.go).
			client.SetBatched(r.URL.Query().Get(model.WSBatchParam) == "1")
			if h.Register(client) {
				break
			}
		}

		client.Run(r.Context())
	}
}
