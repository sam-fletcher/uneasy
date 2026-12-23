package hub

// row_order.go — keeps an older row state from being sent after a newer one.
//
// Every request computes the row state after its own commit and sends it, so two
// quick ones (two scene posts) can read in one order and send in the other. The
// page assigns whatever arrives last, so a player already answered could stay
// named. Each computation takes a ticket before it reads; a send whose ticket is
// older than one already sent is dropped. That loses nothing: the later ticket
// was taken after the earlier request committed, so its read saw that commit.
//
// A ticket orders sends within one server process, which is all there is.

import (
	"context"
	"sync"
)

type rowOrder struct {
	mu           sync.Mutex
	issued, sent map[int64]uint64
}

// RowStateTicket is taken for gameID before reading what a row state is computed from.
func (m *Manager) RowStateTicket(gameID int64) uint64 {
	if m.hold != nil {
		if m.hold.real == nil {
			return 0 // no hubs, so nothing to order
		}
		return m.hold.real.RowStateTicket(gameID)
	}
	m.rows.mu.Lock()
	defer m.rows.mu.Unlock()
	m.rows.issued[gameID]++
	return m.rows.issued[gameID]
}

// SendRowState sends the row state computed under ticket, unless a later one has
// been sent. A held hub (inside a transaction) sends without the check: its event
// may yet be discarded, and must not silence another request's.
func (m *Manager) SendRowState(ctx context.Context, gameID int64, ticket uint64, eventType string, payload any) {
	h, ok := m.Get(gameID)
	if !ok {
		return
	}
	if m.hold != nil {
		h.SendEvent(ctx, eventType, payload)
		return
	}
	// Check and send under one lock. SendEvent only queues, so nothing waits on the network here.
	m.rows.mu.Lock()
	defer m.rows.mu.Unlock()
	if ticket < m.rows.sent[gameID] {
		return
	}
	m.rows.sent[gameID] = ticket
	h.SendEvent(ctx, eventType, payload)
}
