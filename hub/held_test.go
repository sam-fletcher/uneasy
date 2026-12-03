package hub

import (
	"strings"
	"testing"
	"time"
)

// frames reads what a client was sent, minus the heartbeat and presence frames
// the hub adds on its own.
func frames(c *Client) []string {
	var out []string
	for _, msg := range drain(c.send) {
		s := string(msg)
		if strings.Contains(s, `"heartbeat"`) || strings.Contains(s, `"presence`) {
			continue
		}
		out = append(out, s)
	}
	return out
}

// A transaction's events must reach no one until it commits, then arrive in the
// order they were made.
func TestHeldEventsWaitForRelease(t *testing.T) {
	m := NewManager()
	h := m.GetOrCreate(7)
	c := testClient(h, 1)
	h.Register(c)
	frames(c) // whatever the hub sent on registering

	held := m.Hold()
	for _, name := range []string{"first", "second"} {
		hh, ok := held.Manager().Get(7)
		if !ok {
			t.Fatal("a held manager must answer for any table")
		}
		hh.BroadcastEvent(name, nil)
	}
	if got := frames(c); len(got) != 0 {
		t.Fatalf("events reached a client before Release: %v", got)
	}

	held.Release()
	var got []string
	waitFor(t, func() bool {
		got = append(got, frames(c)...)
		return len(got) >= 2
	}, "released events did not arrive")
	if !strings.Contains(got[0], "first") || !strings.Contains(got[1], "second") {
		t.Fatalf("events arrived out of order: %v", got)
	}
}

// A transaction that rolled back must announce nothing, and a late event after
// the decision must not leak out.
func TestHeldEventsDiscardedOnRollback(t *testing.T) {
	m := NewManager()
	h := m.GetOrCreate(7)
	c := testClient(h, 1)
	h.Register(c)
	frames(c)

	held := m.Hold()
	hh, _ := held.Manager().Get(7)
	hh.BroadcastEvent("rolled-back", nil)
	held.Discard()
	hh.BroadcastEvent("late", nil)
	held.Release()

	h.Broadcast([]byte(`{"type":"marker"}`)) // arrives after anything wrongly sent
	var got []string
	waitFor(t, func() bool {
		got = append(got, frames(c)...)
		return len(got) >= 1
	}, "marker never arrived")
	if len(got) != 1 || !strings.Contains(got[0], "marker") {
		t.Fatalf("a discarded event reached a client: %v", got)
	}
}

// The stand-in's proxy hub has no run loop, so a client must never be able to
// block on it: Register refuses (the caller retries and reaches the real hub) and
// Unregister does nothing.
func TestHeldProxyNeverBlocksARegistration(t *testing.T) {
	m := NewManager()
	held := m.Hold()
	proxy, _ := held.Manager().Get(7)
	c := testClient(proxy, 1)

	done := make(chan bool, 1)
	go func() {
		ok := proxy.Register(c)
		proxy.Unregister(c)
		done <- ok
	}()
	select {
	case ok := <-done:
		if ok {
			t.Fatal("a client was registered on a proxy")
		}
	case <-time.After(time.Second):
		t.Fatal("Register or Unregister on a held proxy blocked")
	}
}
