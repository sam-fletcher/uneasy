package hub

import "context"

// Broadcast and BroadcastEvent are the old ctx-less sends, kept for one commit while the call
// sites move to Send / SendEvent. A call here has no request behind it, so it is a stray.
func (h *Hub) Broadcast(msg []byte) { h.Send(context.Background(), msg) }

func (h *Hub) BroadcastEvent(eventType string, payload any) {
	h.SendEvent(context.Background(), eventType, payload)
}
