package hub

// outbox.go — what a move says goes out as one message (ADR-010, "The rule").
//
// A move is a request that changes the game, and it says several things: a plan has closed, the
// scene ended, the row moved on. Sent one by one, a page can draw between them and show a step half
// handed over. So each table has one outbox in memory. A request joins it with the first thing it
// has to say, what it says is added in the order it would have been sent, and when no request that
// joined is still running, everything in the outbox goes out as one message.
//
// WHICH REQUEST SAYS IT. A send names its request through its context (WithRequest, put there by
// handler.JoinOutbox). Plan, roll and asset routes carry no table id, but every message names its
// table, so the request joins that table's outbox when it first speaks there. A request that fails
// before it speaks never joins, and one that never speaks delays nobody.
//
// THE OTHER SENDERS. A player's chat post, or an edit or delete of one (SendChat), goes behind whatever the
// outbox holds, and straight out if it holds nothing: it never keeps the outbox waiting, and it
// cannot pass a log line that is waiting there. A send with no request behind it, or from one that
// has ended, is treated the same way and noted as a stray (Manager.SetStrayHandler), so a test can
// fail on a route that bypasses the outbox. Typing, presence and the drafts of a step being filled
// in skip the outbox altogether: each is replaced by the next, and no page keeps them (they are the
// hub's own, broadcastNow).
//
// THE LIMITS. An entry never waits more than `limit` (3s) for the request it waits for: the outbox
// goes out that long after its first entry whatever is still running. A request never holds the
// outbox for more than `limit` either, counted from when it joined: a stuck request would otherwise
// make every later message at its table wait 3s, until the 30s timeout. After its limit it stops
// counting, and what it says later goes in order behind a non-empty outbox, or straight out.
//
// LOCKS. Request.mu, then outbox.mu: no path takes them the other way. outbox.mu is a leaf. It is
// held while memory is changed and while a frame set is put on the hub's channel with a
// non-blocking send, and never across a database call, a Manager lookup or a wait for the hub's own
// goroutine. A request never waits on the outbox, only hands it what it says, so nothing in a
// transaction can be waiting for it and no cycle with the database's locks can form.
//
// A REQUEST LEAVES THE OUTBOX IT JOINED, never one looked up again by table: a hub that dies and is
// replaced partway through has a new outbox, with a count of its own. A dead hub's outbox does
// nothing: its timers find it closed.

import (
	"bytes"
	"context"
	"sync"
	"time"

	"uneasy/model"
)

// OutboxLimit is how long an entry waits, and how long a request counts, before the outbox lets go
// of both. The page's own wait for a row state (HAND_OFF_MAX_MS in lib/sync/handOff.ts) is the same
// 3s: past it the page can draw half a step, as it always could.
const OutboxLimit = 3 * time.Second

// entry is one message and whether it is a player's chat.
type entry struct {
	msg  []byte
	chat bool
}

// frameSet is what the hub fans out to its clients in one go: the frames in order, and, when there
// are several, the same frames as one table.batch frame for the clients that asked for it.
type frameSet struct {
	msgs  [][]byte
	batch []byte
}

func newFrameSet(msgs [][]byte) frameSet {
	if len(msgs) < 2 {
		return frameSet{msgs: msgs}
	}
	var b bytes.Buffer
	b.WriteString(`{"type":"` + model.EventTableBatch + `","payload":{"events":[`)
	for i, m := range msgs {
		if i > 0 {
			b.WriteByte(',')
		}
		b.Write(m)
	}
	b.WriteString(`]}}`)
	return frameSet{msgs: msgs, batch: b.Bytes()}
}

// forClient is what one client is sent: the batch frame if it asked for one, else each frame.
func (fs frameSet) forClient(c *Client) [][]byte {
	if c.batched && fs.batch != nil {
		return [][]byte{fs.batch}
	}
	return fs.msgs
}

// Request is one HTTP request's standing at the outboxes it has joined.
type Request struct {
	// label names the request in a stray report: "POST /api/tables/7/end-scene".
	label  string
	mu     sync.Mutex
	left   bool
	joined map[*outbox]*member
}

// member is a request's place in one outbox. expired is guarded by that outbox's mu.
type member struct {
	timer   *time.Timer
	expired bool
}

type requestKey struct{}

// WithRequest returns ctx with a new Request in it. label names the request in a report of a stray
// send ("POST /api/tables/7/end-scene"). The caller must call Leave on the Request when the request
// ends, however it ends.
func WithRequest(ctx context.Context, label string) (context.Context, *Request) {
	r := &Request{label: label, joined: map[*outbox]*member{}}
	return context.WithValue(ctx, requestKey{}, r), r
}

// RequestFrom is the request ctx belongs to, or nil.
func RequestFrom(ctx context.Context) *Request {
	r, _ := ctx.Value(requestKey{}).(*Request)
	return r
}

// Leave ends the request's part in every outbox it joined, and lets go of whatever was waiting for
// it. Whatever it says afterwards is a stray.
func (r *Request) Leave() {
	r.mu.Lock()
	r.left = true
	joined := r.joined
	r.joined = nil
	r.mu.Unlock()
	for o, m := range joined {
		o.leave(r, m)
	}
}

type outbox struct {
	hub   *Hub
	limit time.Duration

	mu      sync.Mutex
	dead    bool
	entries [][]byte
	members map[*Request]*member
	timer   *time.Timer
	gen     uint64
}

func newOutbox(h *Hub, limit time.Duration) *outbox {
	return &outbox{hub: h, limit: limit, members: map[*Request]*member{}}
}

// add puts entries behind what the outbox holds, as one step: nothing lands between them. req is
// the request they came from, nil for none. A stray is told to the Manager after the locks are
// released: telling it takes the Manager's lock, walks the stack and logs.
func (o *outbox) add(req *Request, entries []entry) {
	switch o.addHeld(req, entries) {
	case notStray:
	case strayNoRequest:
		o.hub.noteStray("", false)
	case strayEnded:
		o.hub.noteStray(req.label, true)
	}
}

type strayKind int

const (
	notStray strayKind = iota
	strayNoRequest
	strayEnded
)

func (o *outbox) addHeld(req *Request, entries []entry) strayKind {
	moves := false
	for _, e := range entries {
		moves = moves || !e.chat
	}
	// Request.mu first, then the outbox's, always.
	if req != nil {
		req.mu.Lock()
		defer req.mu.Unlock()
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.dead {
		return notStray // nobody is listening: the hub's last client has gone
	}
	counting := false
	stray := notStray
	switch {
	case !moves:
	case req == nil:
		stray = strayNoRequest
	case req.left:
		stray = strayEnded
	default:
		m := req.joined[o]
		if m == nil {
			m = &member{}
			req.joined[o] = m
			o.members[req] = m
			m.timer = time.AfterFunc(o.limit, func() { o.expire(req, m) })
		}
		counting = !m.expired
	}
	for _, e := range entries {
		switch {
		case counting && !e.chat, len(o.entries) > 0:
			// Behind the outbox: a move's own, or a loose send that must not pass what waits.
			if len(o.entries) == 0 {
				o.startTimerLocked()
			}
			o.entries = append(o.entries, e.msg)
		default:
			o.hub.enqueue(frameSet{msgs: [][]byte{e.msg}})
		}
	}
	return stray
}

// startTimerLocked sets the limit on the entries about to be held: it goes out whatever runs on.
func (o *outbox) startTimerLocked() {
	o.gen++
	gen := o.gen
	o.timer = time.AfterFunc(o.limit, func() {
		o.mu.Lock()
		defer o.mu.Unlock()
		// A flush that raced the timer has moved the generation on: that batch is already gone.
		if o.dead || o.gen != gen {
			return
		}
		o.flushLocked()
	})
}

// flushLocked sends what the outbox holds as one set of frames.
func (o *outbox) flushLocked() {
	if o.timer != nil {
		o.timer.Stop()
		o.timer = nil
	}
	o.gen++
	msgs := o.entries
	o.entries = nil
	if len(msgs) > 0 {
		o.hub.enqueue(newFrameSet(msgs))
	}
}

// leave removes the request's place, and flushes if it was the last one the outbox waited for.
func (o *outbox) leave(r *Request, m *member) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if m.timer != nil {
		m.timer.Stop()
	}
	if o.members[r] == m {
		delete(o.members, r)
	}
	if !o.dead && len(o.members) == 0 {
		o.flushLocked()
	}
}

// expire is the request's limit running out: the outbox stops waiting for it.
func (o *outbox) expire(r *Request, m *member) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.dead || m.expired {
		return
	}
	m.expired = true
	if o.members[r] == m {
		delete(o.members, r)
	}
	if len(o.members) == 0 {
		o.flushLocked()
	}
}

// close is the hub's end: nothing is left to hear what the outbox holds, and no timer may act.
func (o *outbox) close() {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.dead = true
	o.entries = nil
	if o.timer != nil {
		o.timer.Stop()
		o.timer = nil
	}
	for r, m := range o.members {
		if m.timer != nil {
			m.timer.Stop()
		}
		delete(o.members, r)
	}
}
