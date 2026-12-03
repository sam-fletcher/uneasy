package hub

import "sync"

// Held lets code that broadcasts as a side effect run inside a database
// transaction without telling anyone before the transaction commits.
//
// The helpers a plan route calls (break an asset, take one, post to the action
// log) write their rows and announce them in one function. Inside a transaction
// that announcement would go out before the commit: a client could refetch and
// read the board as it was, or hear about a change that then rolls back. Hand
// those helpers Held.Manager() instead of the real Manager. Every event sent
// through it is kept in order; Release sends them once the transaction has
// committed, Discard drops them when it has not.
type Held struct {
	real *Manager

	mu     sync.Mutex
	events []heldEvent
	done   bool

	mgr *Manager
}

type heldEvent struct {
	tableID int64
	msg     []byte
}

// Hold returns a Held that delivers to m's hubs when released.
//
// Holds nest: Hold on a held Manager returns a Held whose Release hands its
// events to the outer one, so they still wait for the outer Release. That is
// what keeps a transaction opened inside another (a savepoint, or a callback
// that opens its own) from announcing before the outermost one has committed.
// A nil Manager (a test that wants no hub) holds events and releases them to
// nobody.
func (m *Manager) Hold() *Held {
	h := &Held{real: m}
	h.mgr = &Manager{hold: h}
	return h
}

// Manager is the stand-in to hand to code that broadcasts. It has no hubs of its
// own: Get answers for any table with a proxy hub that keeps what it is sent.
// The proxy is for broadcasting only: Broadcast and BroadcastEvent are safe, and
// every other Hub method (Register, Unregister) is not, because the proxy has no
// run loop or channels and would block forever. GetOrCreate on the stand-in hands
// back the real hub, so a client can never be registered on a proxy.
func (h *Held) Manager() *Manager { return h.mgr }

// Release sends the kept events, in the order they were made, to the real hubs.
// An event for a table with no hub is dropped, as it would have been. After a
// Release or Discard, later events are dropped.
func (h *Held) Release() {
	h.mu.Lock()
	events := h.events
	h.events = nil
	h.done = true
	h.mu.Unlock()
	if h.real == nil {
		return
	}
	for _, e := range events {
		if hub, ok := h.real.Get(e.tableID); ok {
			hub.Broadcast(e.msg)
		}
	}
}

// Discard drops the kept events: the transaction they described did not commit.
func (h *Held) Discard() {
	h.mu.Lock()
	h.events = nil
	h.done = true
	h.mu.Unlock()
}

func (h *Held) add(tableID int64, msg []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.done {
		return
	}
	h.events = append(h.events, heldEvent{tableID: tableID, msg: msg})
}
