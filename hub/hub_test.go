package hub

// Lifecycle tests for the hub's die-when-empty behavior. Clients here are
// constructed with a nil websocket.Conn and never Run() — the tests drive
// Register/Unregister/Broadcast directly and read from client send channels,
// which is exactly the surface run() owns.
//
// Every test runs inside a testing/synctest bubble. The hub's goroutines are
// started inside it, so synctest.Wait() returns exactly when the hub has
// finished reacting to what the test just did (nothing to poll, nothing to
// race), and time.Sleep moves a fake clock, so the real 30-second heartbeat
// costs nothing and every timing claim is exact. The bubble also doubles as
// the leak check: synctest.Test fails a test that leaves a goroutine blocked,
// so each test must stop its hubs (see stop) and not merely abandon them.

import (
	"log/slog"
	"testing"
	"testing/synctest"
	"time"

	dbgen "uneasy/db/gen"
)

func testClient(h *Hub, id int64) *Client {
	return NewClient(h, nil, dbgen.Player{ID: id, DisplayName: "p"}, slog.Default())
}

// stop unregisters the clients so the hub's goroutine exits. A hub lives only
// while it has clients, and a bubble cannot end while one of its goroutines is
// still parked in run(), so a test that is done with a hub says so. Tests defer
// it, so a failing test (t.Fatal runs deferred calls) fails with its own message
// and not with the bubble's deadlock panic. Clients the hub already dropped are
// a no-op.
func stop(h *Hub, cs ...*Client) {
	for _, c := range cs {
		h.Unregister(c)
	}
	synctest.Wait()
}

func TestHubDiesWhenLastClientLeaves(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		if !h.Register(c) {
			t.Fatal("register on a fresh hub must succeed")
		}
		synctest.Wait()
		if _, ok := m.Get(7); !ok {
			t.Fatal("hub died while it had a client")
		}

		h.Unregister(c)
		synctest.Wait()

		if _, ok := m.Get(7); ok {
			t.Fatal("hub was not removed from the manager after its last client left")
		}
		// The dead hub must refuse further registrations rather than block.
		if h.Register(testClient(h, 2)) {
			t.Fatal("register on a dead hub must return false")
		}
		// And a late Unregister (force-dropped client unwinding) must not hang.
		h.Unregister(c)
	})
}

func TestHubSurvivesWhileClientsRemain(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c1, c2 := testClient(h, 1), testClient(h, 2)
		h.Register(c1)
		h.Register(c2)
		defer stop(h, c2)
		synctest.Wait()
		drain(c2.send) // the presence frames from registering
		h.Unregister(c1)
		synctest.Wait()

		// c2 is still connected: the hub must stay registered and reachable,
		// and tell c2 that c1 left.
		if len(drain(c2.send)) == 0 {
			t.Fatal("remaining client never saw the presence update")
		}
		if _, ok := m.Get(7); !ok {
			t.Fatal("hub died while it still had a client")
		}
	})
}

func TestGetOrCreateReplacesDeadHub(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h1 := m.GetOrCreate(7)
		c1 := testClient(h1, 1)
		h1.Register(c1)
		h1.Unregister(c1)
		synctest.Wait()
		if _, ok := m.Get(7); ok {
			t.Fatal("hub was not removed")
		}

		// The WebSocket handler's retry loop: a fresh GetOrCreate must yield a
		// live replacement that accepts registrations and delivers broadcasts.
		h2 := m.GetOrCreate(7)
		if h2 == h1 {
			t.Fatal("GetOrCreate returned the dead hub")
		}
		c2 := testClient(h2, 2)
		if !h2.Register(c2) {
			t.Fatal("register on the replacement hub failed")
		}
		defer stop(h2, c2)
		h2.broadcastNow([]byte(`{"type":"x"}`))
		synctest.Wait()
		got := false
		for _, msg := range drain(c2.send) {
			got = got || string(msg) == `{"type":"x"}`
		}
		if !got {
			t.Fatal("broadcast never reached the client on the replacement hub")
		}
	})
}

func TestSlowClientDropCanEmptyTheHub(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)

		// Never drain c.send: after messageBufferSize undelivered messages the
		// broadcast loop force-drops the client, emptying the hub — which must
		// then die, not linger with zero clients.
		for range messageBufferSize + 8 {
			h.broadcastNow([]byte("m"))
			synctest.Wait() // let run() drain its own buffer
		}

		if _, ok := m.Get(7); ok {
			t.Fatal("hub did not die after force-dropping its only client")
		}
	})
}

// closed reports whether a client's send channel has been closed by the hub —
// the observable signal that run() has fully processed that client's removal.
func closed(ch chan [][]byte) bool {
	for {
		select {
		case _, ok := <-ch:
			if !ok {
				return true
			}
		default:
			return false
		}
	}
}

func TestPresenceRefcountsAccountConnections(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		// Account 100 has two tabs open; account 200 has one.
		c1 := NewClient(h, nil, dbgen.Player{ID: 1, DisplayName: "p", AccountID: 100}, slog.Default())
		c2 := NewClient(h, nil, dbgen.Player{ID: 2, DisplayName: "p", AccountID: 100}, slog.Default())
		c3 := NewClient(h, nil, dbgen.Player{ID: 3, DisplayName: "p", AccountID: 200}, slog.Default())
		h.Register(c1)
		h.Register(c2)
		h.Register(c3)
		synctest.Wait()
		if !m.IsAccountOnline(100) || !m.IsAccountOnline(200) {
			t.Fatal("registered accounts never showed online")
		}

		// Closing one of account 100's two tabs must leave it online.
		h.Unregister(c1)
		synctest.Wait()
		if !closed(c1.send) {
			t.Fatal("unregister of c1 never processed")
		}
		if !m.IsAccountOnline(100) {
			t.Fatal("account with a second live tab went offline after closing one tab")
		}

		// Closing the last tab takes the account offline.
		h.Unregister(c3)
		synctest.Wait()
		if m.IsAccountOnline(200) {
			t.Fatal("account never went offline after its only tab closed")
		}
		h.Unregister(c2)
		synctest.Wait()
		if m.IsAccountOnline(100) {
			t.Fatal("account never went offline after its last tab closed")
		}
	})
}

func TestPresenceDropsForceDroppedClient(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := NewClient(h, nil, dbgen.Player{ID: 1, DisplayName: "p", AccountID: 100}, slog.Default())
		h.Register(c)
		synctest.Wait()
		if !m.IsAccountOnline(100) {
			t.Fatal("account never showed online")
		}

		// Fill the client's send buffer so the next broadcast force-drops it.
		for len(c.send) < cap(c.send) {
			c.send <- [][]byte{[]byte("x")}
		}
		h.broadcastNow([]byte(`{"type":"t"}`))
		synctest.Wait()
		if m.IsAccountOnline(100) {
			t.Fatal("force-dropped client's account never went offline")
		}
	})
}

func drain(ch chan [][]byte) [][]byte {
	var out [][]byte
	for {
		select {
		case set, ok := <-ch:
			if !ok {
				return out
			}
			out = append(out, set...)
		default:
			return out
		}
	}
}

// countHeartbeats empties a client's outbox and returns how many heartbeat
// frames it held.
func countHeartbeats(c *Client) int {
	n := 0
	for _, msg := range drain(c.send) {
		if string(msg) == `{"type":"heartbeat"}` {
			n++
		}
	}
	return n
}

// The heartbeat is what lets a page tell a quiet table from a dead connection,
// so every connected client must get it on the timer, and it must carry nothing.
func TestHubSendsHeartbeatToEveryClient(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c1, c2 := testClient(h, 1), testClient(h, 2)
		h.Register(c1)
		h.Register(c2)
		defer stop(h, c1, c2)
		synctest.Wait()
		drain(c1.send) // registration's presence frames
		drain(c2.send)

		// Not before the interval is up...
		time.Sleep(heartbeatInterval - time.Nanosecond)
		synctest.Wait()
		for _, c := range []*Client{c1, c2} {
			if n := countHeartbeats(c); n != 0 {
				t.Fatalf("client %d heard %d heartbeats before the interval was up", c.player.ID, n)
			}
		}
		// ...exactly one beat on it...
		time.Sleep(time.Nanosecond)
		synctest.Wait()
		for _, c := range []*Client{c1, c2} {
			if n := countHeartbeats(c); n != 1 {
				t.Fatalf("client %d heard %d heartbeats at the first interval, want 1", c.player.ID, n)
			}
		}
		// ...and a steady one after: three more intervals, three more beats
		// (one beat would not prove a timer).
		time.Sleep(3 * heartbeatInterval)
		synctest.Wait()
		for _, c := range []*Client{c1, c2} {
			if n := countHeartbeats(c); n != 3 {
				t.Fatalf("client %d heard %d heartbeats over three intervals, want 3", c.player.ID, n)
			}
		}
	})
}

// A client that is not reading must not be dropped for a heartbeat: only real
// broadcasts decide that, and the heartbeat is skipped for it instead.
func TestHeartbeatSkipsAFullClientWithoutDroppingIt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)
		defer stop(h, c)
		synctest.Wait()

		// Fill the buffer, then let many beats go by.
		for len(c.send) < cap(c.send) {
			c.send <- [][]byte{[]byte("m")}
		}
		time.Sleep(5 * heartbeatInterval)
		synctest.Wait()

		// Nothing was dropped, and nothing was squeezed in beside the filler.
		if _, ok := m.Get(7); !ok {
			t.Fatal("a full client was dropped by the heartbeat: the hub died")
		}
		if len(c.send) != cap(c.send) {
			t.Fatalf("send buffer holds %d of %d: a beat changed a full buffer", len(c.send), cap(c.send))
		}
		if closed(c.send) {
			t.Fatal("a full client was dropped by the heartbeat")
		}

		// It was skipped, not struck off: once it reads again the beats resume.
		// (closed drained the buffer above.)
		time.Sleep(heartbeatInterval)
		synctest.Wait()
		if n := countHeartbeats(c); n != 1 {
			t.Fatalf("after catching up the client heard %d heartbeats at the next interval, want 1", n)
		}
	})
}
