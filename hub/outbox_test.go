package hub

// The outbox (outbox.go, ADR-010). Every test runs in a synctest bubble: the 3s limits are the
// fake clock's, so "after 3s" is exact and costs nothing, and synctest.Wait() returns once the hub
// has finished reacting.

import (
	"context"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

// table is a hub with one registered client, and the manager that made it.
type table struct {
	m *Manager
	h *Hub
	c *Client
}

func newTable(t *testing.T, batched bool) *table {
	t.Helper()
	m := NewManager()
	h := m.GetOrCreate(7)
	c := testClient(h, 1)
	c.SetBatched(batched)
	if !h.Register(c) {
		t.Fatal("register on a fresh hub must succeed")
	}
	synctest.Wait()
	frames(c) // what the hub sent on registering
	return &table{m: m, h: h, c: c}
}

// say sends event `name` as a move of req's.
func (tb *table) say(ctx context.Context, name string) { tb.h.SendEvent(ctx, name, nil) }

// sets reads what the client was sent as the sets it was sent in: each set is the frames of one
// slot of its queue, minus the heartbeat and presence frames the hub adds on its own.
func sets(c *Client) [][]string {
	var out [][]string
	for {
		select {
		case set, ok := <-c.send:
			if !ok {
				return out
			}
			var one []string
			for _, f := range set {
				s := string(f)
				if strings.Contains(s, `"heartbeat"`) || strings.Contains(s, `"presence`) {
					continue
				}
				one = append(one, s)
			}
			if len(one) > 0 {
				out = append(out, one)
			}
		default:
			return out
		}
	}
}

func names(t *testing.T, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("got %d frames %v, want %v", len(got), got, want)
	}
	for i, w := range want {
		if !strings.Contains(got[i], `"`+w+`"`) {
			t.Fatalf("frame %d is %s, want %q (all: %v)", i, got[i], w, got)
		}
	}
}

// A request's messages wait for the request to end, then go out together, in the order sent.
func TestOutboxHoldsAMoveUntilItEnds(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)

		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "plan.resolved")
		tb.say(ctx, "scene.ended")
		synctest.Wait()
		if got := sets(tb.c); len(got) != 0 {
			t.Fatalf("a move's messages went out before it ended: %v", got)
		}

		tb.say(ctx, "row_state.changed")
		req.Leave()
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("a move went out in %d sets, want 1: %v", len(got), got)
		}
		names(t, got[0], "plan.resolved", "scene.ended", "row_state.changed")
	})
}

// A page that asked for the new form is sent one table.batch frame; an old tab the same frames one
// after another. Both are one slot of the client's queue.
func TestOutboxBatchFrameAndOldTabFrames(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := m.GetOrCreate(7)
		newTab, oldTab := testClient(h, 1), testClient(h, 2)
		newTab.SetBatched(true)
		h.Register(newTab)
		h.Register(oldTab)
		defer stop(h, newTab, oldTab)
		synctest.Wait()
		sets(newTab)
		sets(oldTab)

		ctx, req := WithRequest(context.Background(), "test")
		h.SendEvent(ctx, "a", map[string]int{"n": 1})
		h.SendEvent(ctx, "b", nil)
		req.Leave()
		synctest.Wait()

		got := sets(newTab)
		if len(got) != 1 || len(got[0]) != 1 {
			t.Fatalf("a batched page should get one frame in one slot, got %v", got)
		}
		if !strings.HasPrefix(got[0][0], `{"type":"table.batch","payload":{"events":[`) ||
			!strings.Contains(got[0][0], `{"type":"a","payload":{"n":1}},{"type":"b","payload":null}`) {
			t.Fatalf("the batch frame is wrong: %s", got[0][0])
		}
		got = sets(oldTab)
		if len(got) != 1 {
			t.Fatalf("an old tab's frames should share one slot, got %v", got)
		}
		names(t, got[0], "a", "b")
	})
}

// A single message is sent as it is, to a page that asked for the batch form too.
func TestOutboxSingleMessageIsNotWrapped(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, true)
		defer stop(tb.h, tb.c)
		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "only")
		req.Leave()
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("got %v", got)
		}
		names(t, got[0], "only")
		if strings.Contains(got[0][0], "table.batch") {
			t.Fatalf("a single message was wrapped: %s", got[0][0])
		}
	})
}

// Two moves that overlap are sent as one, in the order today's messages would have been sent: A
// does not send last what it said first.
func TestOutboxOverlappingRequestsKeepTheOrderAndGoTogether(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		ctxA, a := WithRequest(context.Background(), "test")
		ctxB, b := WithRequest(context.Background(), "test")
		tb.say(ctxA, "a1")
		tb.say(ctxB, "b1")
		tb.say(ctxA, "a2")
		a.Leave()
		synctest.Wait()
		if got := sets(tb.c); len(got) != 0 {
			t.Fatalf("went out while B was still running: %v", got)
		}
		tb.say(ctxB, "b2")
		b.Leave()
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("got %v, want one set", got)
		}
		names(t, got[0], "a1", "b1", "a2", "b2")
	})
}

// A request that says nothing never joins: it delays nobody.
func TestOutboxSilentRequestDelaysNobody(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		_, silent := WithRequest(context.Background(), "test")
		defer silent.Leave()
		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "x")
		req.Leave()
		synctest.Wait()
		if got := sets(tb.c); len(got) != 1 {
			t.Fatalf("a request that said nothing held the outbox: %v", got)
		}
	})
}

// A chat post goes behind what the outbox holds and never keeps it waiting; with nothing held it
// goes straight out.
func TestOutboxChatGoesBehindAndNeverWaits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)

		chatCtx, chat := WithRequest(context.Background(), "test")
		tb.h.SendChat(chatCtx, "scene_post.created", nil)
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("a post into an empty outbox must go straight out: %v", got)
		}
		chat.Leave()

		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "log.line")
		chatCtx2, chat2 := WithRequest(context.Background(), "test")
		tb.h.SendChat(chatCtx2, "scene_post.created", nil)
		chat2.Leave()
		synctest.Wait()
		if got := sets(tb.c); len(got) != 0 {
			t.Fatalf("a post passed a log line that was waiting: %v", got)
		}
		req.Leave()
		synctest.Wait()
		got = sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("got %v", got)
		}
		names(t, got[0], "log.line", "scene_post.created")
	})
}

// Chat never starts a batch: a post sent while the outbox is empty is out at once, so a later move
// is not held up by it.
func TestOutboxChatDoesNotJoin(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		chatCtx, chat := WithRequest(context.Background(), "test")
		defer chat.Leave()
		tb.h.SendChat(chatCtx, "scene_post.created", nil) // the post request is still running
		synctest.Wait()
		sets(tb.c)

		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "x")
		req.Leave()
		synctest.Wait()
		if got := sets(tb.c); len(got) != 1 {
			t.Fatalf("a post request still running held a move: %v", got)
		}
	})
}

// 3s after its first entry the outbox goes out whatever is still running, and what the same request
// says later goes out after it, in order.
func TestOutboxLimitFlushesAndLaterSendsStayInOrder(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "first")
		time.Sleep(OutboxLimit - time.Millisecond)
		synctest.Wait()
		if got := sets(tb.c); len(got) != 0 {
			t.Fatalf("went out before the limit: %v", got)
		}
		time.Sleep(2 * time.Millisecond)
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("the limit did not send the outbox: %v", got)
		}
		names(t, got[0], "first")

		tb.say(ctx, "second")
		req.Leave()
		synctest.Wait()
		got = sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("got %v", got)
		}
		names(t, got[0], "second")
	})
}

// A request that holds the outbox for more than 3s stops counting: another player's tap goes out
// when it ends, without waiting for it, and does not wait the full limit.
func TestOutboxStuckRequestStopsCountingAfterTheLimit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		stuckCtx, stuck := WithRequest(context.Background(), "test")
		defer stuck.Leave()
		tb.say(stuckCtx, "stuck.news")
		time.Sleep(OutboxLimit + time.Second)
		synctest.Wait()
		names(t, sets(tb.c)[0], "stuck.news")

		start := time.Now()
		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "tap")
		time.Sleep(50 * time.Millisecond)
		req.Leave()
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("another player's tap waited for the stuck request: %v", got)
		}
		names(t, got[0], "tap")
		if waited := time.Since(start); waited > time.Second {
			t.Fatalf("the tap waited %v", waited)
		}

		// What the stuck request says now goes in order, straight out, and is no stray.
		var strays []string
		tb.m.SetStrayHandler(func(site string, _ bool) { strays = append(strays, site) })
		tb.say(stuckCtx, "stuck.later")
		synctest.Wait()
		names(t, sets(tb.c)[0], "stuck.later")
		if len(strays) != 0 {
			t.Fatalf("an expired request's send was called a stray: %v", strays)
		}
	})
}

// An expired request's later send still goes behind what is held, not past it.
func TestOutboxExpiredRequestSendsBehindAHeldOutbox(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		stuckCtx, stuck := WithRequest(context.Background(), "test")
		defer stuck.Leave()
		tb.say(stuckCtx, "stuck.news")
		time.Sleep(OutboxLimit + time.Second)
		synctest.Wait()
		sets(tb.c)

		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "other")
		tb.say(stuckCtx, "stuck.later") // behind "other", which is waiting for its own request
		synctest.Wait()
		if got := sets(tb.c); len(got) != 0 {
			t.Fatalf("a send passed what was held: %v", got)
		}
		req.Leave()
		synctest.Wait()
		names(t, sets(tb.c)[0], "other", "stuck.later")
	})
}

// A send after its request has ended is a stray and goes out behind what is held.
func TestOutboxSendAfterLeaveIsAStray(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		var strays []string
		tb.m.SetStrayHandler(func(site string, _ bool) { strays = append(strays, site) })

		ctx, req := WithRequest(context.Background(), "test")
		tb.say(ctx, "x")
		req.Leave()
		synctest.Wait()
		sets(tb.c)
		tb.say(ctx, "late")
		tb.say(context.Background(), "nobody")
		tb.h.SendChat(context.Background(), "scene_post.created", nil)
		synctest.Wait()
		if len(strays) != 2 {
			t.Fatalf("want 2 strays (late, nobody; not the chat post), got %v", strays)
		}
		if !strings.Contains(strays[0], "hub/outbox_test.go") ||
			!strings.Contains(strays[0], "request test had already ended") {
			t.Fatalf("a stray must name the code that sent it, got %q", strays[0])
		}
		if got := sets(tb.c); len(got) != 3 {
			t.Fatalf("strays must still be delivered: %v", got)
		}
	})
}

// A request leaves the hub it joined, not one looked up again by table: a hub that dies and is
// replaced partway through must not have its count changed by the old request, and a timer still
// pending when its hub dies does nothing.
func TestOutboxRequestLeavesTheHubItJoined(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		old := m.GetOrCreate(7)
		c1 := testClient(old, 1)
		old.Register(c1)
		synctest.Wait()
		sets(c1)

		ctx, req := WithRequest(context.Background(), "test")
		old.SendEvent(ctx, "to.old.hub", nil) // joins the old hub's outbox, with a timer pending
		old.Unregister(c1)                    // its last page leaves: the hub dies
		synctest.Wait()
		if _, ok := m.Get(7); ok {
			t.Fatal("the hub should have died")
		}

		fresh := m.GetOrCreate(7)
		c2 := testClient(fresh, 2)
		fresh.Register(c2)
		defer stop(fresh, c2)
		synctest.Wait()
		sets(c2)

		// The same request now speaks to the new hub: it joins that hub's outbox, once.
		fresh.SendEvent(ctx, "to.new.hub", nil)
		// Another request's tap at the new hub, which must not wait for the old request's count.
		ctx2, req2 := WithRequest(context.Background(), "test")
		fresh.SendEvent(ctx2, "other", nil)
		req2.Leave()
		synctest.Wait()
		if got := sets(c2); len(got) != 0 {
			t.Fatalf("the outbox did not wait for the request that joined it: %v", got)
		}
		req.Leave() // leaves old (dead) and fresh, each once
		synctest.Wait()
		got := sets(c2)
		if len(got) != 1 {
			t.Fatalf("got %v, want one set", got)
		}
		names(t, got[0], "to.new.hub", "other")

		// A timer pending on a dead hub does nothing, long after.
		ctx3, req3 := WithRequest(context.Background(), "test")
		defer req3.Leave()
		fresh2 := m.GetOrCreate(8)
		c3 := testClient(fresh2, 3)
		fresh2.Register(c3)
		synctest.Wait()
		sets(c3)
		fresh2.SendEvent(ctx3, "doomed", nil)
		fresh2.Unregister(c3)
		synctest.Wait()
		time.Sleep(2 * OutboxLimit) // the timers fire on a dead hub
		synctest.Wait()
		if got := sets(c3); len(got) != 0 {
			t.Fatalf("a dead hub's outbox sent: %v", got)
		}
		if n := len(fresh2.broadcast); n != 0 {
			t.Fatalf("a timer pending when its hub died put %d frame sets on the dead hub's queue", n)
		}
	})
}

// A transaction that rolled back says nothing, and does not join: it delays nobody. One that commits
// joins when it releases, all of a table's events in one step.
func TestOutboxHeldEventsJoinAtReleaseAndRollbackNeverJoins(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		ctx, req := WithRequest(context.Background(), "test")
		other, otherReq := WithRequest(context.Background(), "test")

		rolled := tb.m.Hold()
		hh, _ := rolled.Manager().Get(7)
		hh.SendEvent(ctx, "rolled.back", nil)
		rolled.Discard()
		tb.say(other, "other")
		otherReq.Leave()
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("a request that rolled back held the outbox, or sent: %v", got)
		}
		names(t, got[0], "other")

		held := tb.m.Hold()
		hh, _ = held.Manager().Get(7)
		hh.SendEvent(ctx, "one", nil)
		hh.SendEvent(ctx, "two", nil)
		synctest.Wait()
		if got := sets(tb.c); len(got) != 0 {
			t.Fatalf("held events went out before the commit: %v", got)
		}
		held.Release(ctx)
		synctest.Wait()
		if got := sets(tb.c); len(got) != 0 {
			t.Fatalf("a released transaction went out before its request ended: %v", got)
		}
		req.Leave()
		synctest.Wait()
		got = sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("got %v", got)
		}
		names(t, got[0], "one", "two")
	})
}

// Nothing a request has sent can land between the events of one Release.
func TestOutboxReleaseAddsAllItsEventsTogether(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		ctx, req := WithRequest(context.Background(), "test")
		held := tb.m.Hold()
		hh, _ := held.Manager().Get(7)
		for _, n := range []string{"e1", "e2", "e3"} {
			hh.SendEvent(ctx, n, nil)
		}
		var wg sync.WaitGroup
		other, otherReq := WithRequest(context.Background(), "test")
		wg.Go(func() {
			for range 5 {
				tb.say(other, "noise")
			}
		})
		held.Release(ctx)
		wg.Wait()
		req.Leave()
		otherReq.Leave()
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("got %v", got)
		}
		var seen []string
		for _, f := range got[0] {
			if strings.Contains(f, "noise") {
				seen = append(seen, "noise")
			} else {
				seen = append(seen, f[strings.Index(f, `"e`)+1:strings.Index(f, `"e`)+3])
			}
		}
		// e1 e2 e3 contiguous, wherever the noise falls around them.
		joined := strings.Join(seen, ",")
		if !strings.Contains(joined, "e1,e2,e3") {
			t.Fatalf("a Release's events were split by another request's: %s", joined)
		}
	})
}

// A full queue used to drop a message silently. A move's news lost whole would leave every page
// wrong, so the hub drops its clients instead, and they reconnect and read again. The hub's loop is
// not running while the queue is filled, so it is full for certain.
func TestOutboxFullQueueDropsClientsInsteadOfLosingNews(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		h := newHub(7, m)
		c := testClient(h, 1)
		h.clients[c] = struct{}{} // as registered, before the loop starts

		for range messageBufferSize {
			h.broadcastNow([]byte(`{"type":"x"}`))
		}
		if len(h.overflow) != 0 {
			t.Fatal("the queue overflowed before it was full")
		}
		h.broadcastNow([]byte(`{"type":"lost"}`)) // no room: the set is lost
		if len(h.overflow) != 1 {
			t.Fatal("a frame set that could not be queued must be reported to the loop")
		}

		go h.run()
		synctest.Wait()
		select {
		case <-h.done:
		default:
			t.Fatal("a hub that lost a frame set must have dropped its clients, and so ended")
		}
		if !closed(c.send) {
			t.Fatal("the client was not dropped, so it would never reconnect and read again")
		}
	})
}

// No entry waits more than the limit for the requests it waits for, even when they overlap so that
// the outbox is never without one for long: A's own limit runs out at 3s with B still counted.
func TestOutboxNoEntryWaitsMoreThanTheLimit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		ctxA, a := WithRequest(context.Background(), "test")
		defer a.Leave()
		ctxB, b := WithRequest(context.Background(), "test")
		defer b.Leave()
		tb.say(ctxA, "a")
		time.Sleep(OutboxLimit - 500*time.Millisecond)
		tb.say(ctxB, "b") // B joins late, and stays: its own limit is 2.5s after A's flush is due
		time.Sleep(600 * time.Millisecond)
		synctest.Wait()
		got := sets(tb.c)
		if len(got) != 1 {
			t.Fatalf("an entry waited past the limit for requests still running: %v", got)
		}
		names(t, got[0], "a", "b")
	})
}

// The page's frame set takes one slot, whatever it holds, for an old tab too.
func TestOutboxOneSlotForAMove(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		ctx, req := WithRequest(context.Background(), "test")
		for range 40 {
			tb.say(ctx, "m")
		}
		req.Leave()
		synctest.Wait()
		if got := len(tb.c.send); got != 1 {
			t.Fatalf("a move took %d slots of the client's queue, want 1", got)
		}
	})
}

// Telling the Manager of a stray takes its lock, walks the stack and logs: none of that may happen
// with the outbox's lock held. A handler that sends from inside the stray report would deadlock if
// it did.
func TestOutboxStrayIsReportedWithNoLockHeld(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tb := newTable(t, false)
		defer stop(tb.h, tb.c)
		reported := 0
		tb.m.SetStrayHandler(func(string, bool) {
			reported++
			if reported == 1 {
				tb.h.SendChat(context.Background(), "from.the.report", nil) // takes the outbox's lock
			}
		})
		tb.say(context.Background(), "stray")
		synctest.Wait()
		if reported != 1 {
			t.Fatalf("the stray was reported %d times, want 1", reported)
		}
		if got := sets(tb.c); len(got) != 2 {
			t.Fatalf("got %v", got)
		}
	})
}
