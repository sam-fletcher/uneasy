package hub

import (
	"context"
	"strings"
	"testing"
	"testing/synctest"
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
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)
		defer stop(h, c)
		synctest.Wait()
		frames(c) // whatever the hub sent on registering

		held := m.Hold()
		for _, name := range []string{"first", "second"} {
			hh, ok := held.Manager().Get(7)
			if !ok {
				t.Fatal("a held manager must answer for any table")
			}
			hh.SendEvent(context.Background(), name, nil)
		}
		synctest.Wait() // a leak would have reached the client by now
		if got := frames(c); len(got) != 0 {
			t.Fatalf("events reached a client before Release: %v", got)
		}

		held.Release(context.Background())
		synctest.Wait()
		got := frames(c)
		if len(got) != 2 {
			t.Fatalf("released events did not all arrive: %v", got)
		}
		if !strings.Contains(got[0], "first") || !strings.Contains(got[1], "second") {
			t.Fatalf("events arrived out of order: %v", got)
		}
	})
}

// A transaction that rolled back must announce nothing, and a late event after
// the decision must not leak out.
func TestHeldEventsDiscardedOnRollback(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)
		defer stop(h, c)
		synctest.Wait()
		frames(c)

		held := m.Hold()
		hh, _ := held.Manager().Get(7)
		hh.SendEvent(context.Background(), "rolled-back", nil)
		held.Discard()
		hh.SendEvent(context.Background(), "late", nil)
		held.Release(context.Background())

		h.broadcastNow([]byte(`{"type":"marker"}`)) // arrives after anything wrongly sent
		synctest.Wait()
		got := frames(c)
		if len(got) != 1 || !strings.Contains(got[0], "marker") {
			t.Fatalf("a discarded event reached a client: %v", got)
		}
	})
}

// The stand-in's proxy hub has no run loop, so a client must never be able to
// block on it: Register refuses (the caller retries and reaches the real hub) and
// Unregister does nothing.
func TestHeldProxyNeverBlocksARegistration(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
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
		// Wait returns once the goroutine has finished or is durably blocked, so
		// an answer still missing here means it blocked on the proxy.
		synctest.Wait()
		select {
		case ok := <-done:
			if ok {
				t.Fatal("a client was registered on a proxy")
			}
		default:
			t.Fatal("Register or Unregister on a held proxy blocked")
		}
	})
}

// A transaction opened inside another (a savepoint) holds on the outer one's held
// Manager. Its commit must not announce anything: its events join the outer
// transaction's and wait for that one's commit. Its rollback drops only its own.
func TestNestedHoldWaitsForTheOutermostRelease(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		c := testClient(h, 1)
		h.Register(c)
		defer stop(h, c)
		synctest.Wait()
		frames(c)

		send := func(mgr *Manager, name string) {
			hh, _ := mgr.Get(7)
			hh.SendEvent(context.Background(), name, nil)
		}
		outer := m.Hold()
		send(outer.Manager(), "outer-first")
		committed := outer.Manager().Hold()
		send(committed.Manager(), "inner-committed")
		committed.Release(context.Background())
		rolledBack := outer.Manager().Hold()
		send(rolledBack.Manager(), "inner-rolled-back")
		rolledBack.Discard()
		send(outer.Manager(), "outer-last")

		h.broadcastNow([]byte(`{"type":"marker"}`)) // anything released early arrives before it
		synctest.Wait()
		got := frames(c)
		if len(got) != 1 || !strings.Contains(got[0], "marker") {
			t.Fatalf("a nested Release announced before the outer one: %v", got)
		}

		outer.Release(context.Background())
		synctest.Wait()
		got = frames(c)
		want := []string{"outer-first", "inner-committed", "outer-last"}
		if len(got) != len(want) {
			t.Fatalf("got %v, want %v", got, want)
		}
		for i, w := range want {
			if !strings.Contains(got[i], w) {
				t.Fatalf("event %d: got %s, want %s (all: %v)", i, got[i], w, got)
			}
		}
	})
}

// A nil Manager (a test with no hubs) can still be held: its events go nowhere.
func TestHoldOnNilManager(t *testing.T) {
	var m *Manager
	held := m.Hold()
	hh, ok := held.Manager().Get(7)
	if !ok {
		t.Fatal("a held manager must answer for any table")
	}
	hh.SendEvent(context.Background(), "x", nil)
	if held.Manager().IsAccountOnline(1) {
		t.Fatal("nobody is online on a nil Manager")
	}
	held.Release(context.Background())
}
