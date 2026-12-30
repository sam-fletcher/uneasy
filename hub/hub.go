// Package hub implements the per-table WebSocket hub.
//
// Architecture overview:
//
//	Manager (singleton)
//	  └─ Hub (one goroutine per active game table)
//	       └─ Client (one goroutine pair per connected browser tab)
//
// The Hub's Run() goroutine is the sole owner of the clients map — no mutex
// needed on that map. All mutations go through channels. This is the canonical
// Go concurrency pattern for fan-out over a dynamic set of goroutines.
package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

const (
	messageBufferSize = 256 // Channel buffer depth for broadcast and client sends

	// pingInterval is how often the server sends a WebSocket ping. The browser
	// answers with an automatic pong; this keeps idle connections alive across
	// proxies (LBs, dev tooling) that would otherwise close them, and lets us
	// notice dead peers within a bounded window.
	pingInterval = 30 * time.Second
	// pingTimeout is how long we wait for the pong before declaring the
	// connection dead and tearing it down.
	pingTimeout = 10 * time.Second

	// heartbeatInterval is how often the hub sends every connected client an
	// app-level heartbeat event. The protocol ping above is answered by the
	// browser itself and never reaches the page, so a page whose connection died
	// silently (a network switch leaves the socket "open" but dead) cannot tell
	// from it. The heartbeat is a message the page can see: if the page hears
	// nothing for well over this interval, it closes the socket and reconnects.
	// The page's limit (HEARTBEAT_SILENCE_MS in lib/sync/ws.ts) must stay comfortably
	// above this.
	//
	// It is memory only, sent to the sockets the hub already holds. Nothing here
	// may touch the database: the free-tier database bills for the time it is
	// awake, and a periodic query would keep it awake.
	heartbeatInterval = 30 * time.Second
)

// heartbeatMsg is the whole heartbeat frame, built once. It is deliberately not
// a model.WSMessage: that would add a "payload":null to every frame for nothing.
var heartbeatMsg = []byte(`{"type":"` + model.EventHeartbeat + `"}`)

// heartbeatSet is the heartbeat as the one-frame set a client's send queue holds.
var heartbeatSet = [][]byte{heartbeatMsg}

// ── Manager ───────────────────────────────────────────────────────────────────

// Manager creates and tracks one Hub per active game table.
// It is safe for concurrent use.
type Manager struct {
	mu   sync.RWMutex
	hubs map[int64]*Hub
	// presence refcounts live WebSocket connections per account, across every
	// table (app-wide, not per-game): an account with two tabs open counts 2.
	// Maintained by each hub's run() goroutine on the register / unregister /
	// force-drop paths, read by HTTP handlers via IsAccountOnline.
	presence map[int64]int
	// lastUsed is when each player last used their table (table_use.go). Guarded
	// by mu, like presence.
	lastUsed map[int64]time.Time
	// lastMoved is when each player last made a move (moves.go). Guarded by mu.
	lastMoved map[int64]time.Time
	// hold is set only on the stand-in a Held hands out (see held.go): its hubs keep
	// what they are sent instead of delivering it.
	hold *Held
	// rows orders the row states sent to each game (row_order.go).
	rows rowOrder
	// plans orders the copies of each plan sent to its table (plan_order.go).
	plans planOrder
	// outboxLimit is how long a hub's outbox waits (outbox.go). Fixed at OutboxLimit outside tests.
	outboxLimit time.Duration
	// onStray, when set, hears of every send with no request behind it (outbox.go). Guarded by mu.
	onStray func(site string, requestEnded bool)
	// log is where the hub reports what it cannot otherwise say: a stray send, a queue that
	// overflowed. Discarded until SetLogger.
	log *slog.Logger
}

// NewManager returns a ready Manager.
func NewManager() *Manager {
	return &Manager{
		hubs:      make(map[int64]*Hub),
		presence:  make(map[int64]int),
		lastUsed:  make(map[int64]time.Time),
		lastMoved: make(map[int64]time.Time),
		rows:      rowOrder{issued: make(map[int64]uint64), sent: make(map[int64]uint64)},
		plans:     planOrder{issued: make(map[int64]uint64)},

		outboxLimit: OutboxLimit,
		log:         slog.New(slog.DiscardHandler),
	}
}

// SetLogger says where the hubs report a stray send or an overflowing queue. Call it before the
// first hub is made; the default discards them.
func (m *Manager) SetLogger(l *slog.Logger) { m.log = l }

// IsAccountOnline reports whether the account has at least one live WebSocket
// connection to any table. "Online" therefore means "has a table open right
// now" — a user reading their profile page (no WS) counts as offline.
func (m *Manager) IsAccountOnline(accountID int64) bool {
	if m == nil {
		return false
	}
	if m.hold != nil {
		return m.hold.real.IsAccountOnline(accountID)
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.presence[accountID] > 0
}

// SetStrayHandler makes fn hear of every send that has no live request behind it (hub/outbox.go),
// with where it came from, and whether it came from a request that had already ended (a goroutine
// that outlived its route) as against one with no request on its context at all. A test's router
// sets one to fail on a route that bypasses the outbox. Without one a stray is only logged.
func (m *Manager) SetStrayHandler(fn func(site string, requestEnded bool)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onStray = fn
}

// SetOutboxLimit changes how long an outbox waits, for hubs made after it. For tests only.
func (m *Manager) SetOutboxLimit(d time.Duration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.outboxLimit = d
}

// noteStray tells the handler (or the log) that something sent with no request behind it. The site
// is the code that sent, as the frames outside this package, nearest first: the nearest is often a
// helper (broadcastEvent), and production's warning prints no stack, so the chain names the route's
// own code too. An ended request is named by its label.
func (m *Manager) noteStray(label string, ended bool) {
	site := strayChain()
	if ended {
		site = "request " + label + " had already ended: " + site
	} else {
		site = "no request on the context: " + site
	}
	m.mu.RLock()
	fn := m.onStray
	m.mu.RUnlock()
	if fn != nil {
		fn(site, ended)
		return
	}
	m.log.Warn("hub: a move's message was sent outside its request", "site", site)
}

// strayChain is the frames outside this package's own code, nearest first, as file:line.
func strayChain() string {
	pcs := make([]uintptr, 32)
	n := runtime.Callers(3, pcs)
	frames := runtime.CallersFrames(pcs[:n])
	var out []string
	for len(out) < 5 {
		f, more := frames.Next()
		if (!strings.HasPrefix(f.Function, "uneasy/hub.") || strings.HasSuffix(f.File, "_test.go")) &&
			!strings.HasPrefix(f.Function, "runtime.") && !strings.HasPrefix(f.Function, "testing.") &&
			!strings.HasPrefix(f.Function, "net/http.") {
			out = append(out, fmt.Sprintf("%s:%d", shortFile(f.File), f.Line))
		}
		if !more {
			break
		}
	}
	if len(out) == 0 {
		return "unknown"
	}
	return strings.Join(out, " < ")
}

// shortFile is the last two elements of a path: handler/ws.go.
func shortFile(path string) string {
	parts := strings.Split(path, "/")
	if len(parts) > 2 {
		parts = parts[len(parts)-2:]
	}
	return strings.Join(parts, "/")
}

// presenceInc / presenceDec adjust the connection refcount for an account.
// Called only from hub run() goroutines, mirroring the exact points where a
// client enters or leaves a hub's clients map so the two can't drift.
func (m *Manager) presenceInc(accountID int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.presence[accountID]++
}

func (m *Manager) presenceDec(accountID int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.presence[accountID] <= 1 {
		delete(m.presence, accountID)
		return
	}
	m.presence[accountID]--
}

// GetOrCreate returns the hub for tableID, creating and starting it if needed.
//
// The returned hub may be concurrently shutting down (its last client just
// left). Callers registering a client must use the Register return value and
// retry with a fresh GetOrCreate on failure — see handler.WebSocket.
func (m *Manager) GetOrCreate(tableID int64) *Hub {
	if m.hold != nil {
		return m.hold.real.GetOrCreate(tableID) // a client registers on the real hub, never a held one
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if h, ok := m.hubs[tableID]; ok {
		return h
	}
	h := newHub(tableID, m)
	m.hubs[tableID] = h
	go h.run()
	return h
}

// remove deletes the tableID entry iff it still maps to h — a dying hub must
// not evict the fresh hub that may have already replaced it.
func (m *Manager) remove(tableID int64, h *Hub) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.hubs[tableID] == h {
		delete(m.hubs, tableID)
	}
}

// Get returns the hub for tableID if it exists.
func (m *Manager) Get(tableID int64) (*Hub, bool) {
	if m.hold != nil {
		return &Hub{tableID: tableID, held: m.hold}, true
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	h, ok := m.hubs[tableID]
	return h, ok
}

// ── Hub ───────────────────────────────────────────────────────────────────────

// Hub maintains the set of active WebSocket clients for one game table.
// All fields are owned by the run() goroutine; never access them directly.
//
// A hub's run() goroutine exits when its last client leaves (see
// dieIfEmpty), removing itself from the Manager so idle tables cost
// nothing. `done` is closed at that point; Register and Unregister select
// against it so they can never block on a dead hub.
type Hub struct {
	tableID    int64
	manager    *Manager
	clients    map[*Client]struct{}
	register   chan *Client
	unregister chan *Client
	broadcast  chan frameSet
	// overflow is signalled when broadcast was full and a frame set could not be queued: the run
	// loop then drops every client, who reconnect and read the table again, because a move's news
	// lost whole is worse than a dropped page.
	overflow chan struct{}
	done     chan struct{}
	// out holds what the requests at this table have to say until they are done (outbox.go).
	out *outbox
	// held is set only on the proxies a held Manager returns: Broadcast keeps the
	// message there instead of queueing it on a hub that does not exist.
	held *Held
}

func newHub(tableID int64, m *Manager) *Hub {
	h := &Hub{
		tableID:    tableID,
		manager:    m,
		clients:    make(map[*Client]struct{}),
		register:   make(chan *Client),
		unregister: make(chan *Client),
		broadcast:  make(chan frameSet, messageBufferSize),
		overflow:   make(chan struct{}, 1),
		done:       make(chan struct{}),
	}
	limit := OutboxLimit
	if m != nil && m.outboxLimit > 0 {
		limit = m.outboxLimit
	}
	h.out = newOutbox(h, limit)
	return h
}

// run is the hub's event loop. It must be called in its own goroutine.
// It returns — ending the hub's life — once the last client is gone.
func (h *Hub) run() {
	heartbeat := time.NewTicker(heartbeatInterval)
	defer heartbeat.Stop()

	for {
		select {
		case <-heartbeat.C:
			h.pushHeartbeat()

		case client := <-h.register:
			h.clients[client] = struct{}{}
			h.manager.presenceInc(client.player.AccountID)
			h.pushPresence()

		case client := <-h.unregister:
			if _, ok := h.clients[client]; ok {
				delete(h.clients, client)
				client.close()
				h.manager.presenceDec(client.player.AccountID)
				if h.dieIfEmpty() {
					return
				}
				h.pushPresence()
			}

		case <-h.overflow:
			// The hub could not keep up with what was sent to it, and a frame set was lost. Every
			// page that missed it must read again, so they are all dropped: each reconnects.
			h.manager.log.Warn("hub: broadcast queue overflowed, dropping every client", "table_id", h.tableID)
			for client := range h.clients {
				client.close()
				delete(h.clients, client)
				h.manager.presenceDec(client.player.AccountID)
			}
			if h.dieIfEmpty() {
				return
			}

		case fs := <-h.broadcast:
			dropped := false
			for client := range h.clients {
				if !client.deliver(fs.forClient(client)) {
					// Client's send buffer is full — drop it.
					client.close()
					delete(h.clients, client)
					h.manager.presenceDec(client.player.AccountID)
					dropped = true
				}
			}
			// Only a drop can empty the map here. A fresh hub whose first
			// client hasn't registered yet must not die on a stray
			// broadcast — its Register is already on the way.
			if dropped && h.dieIfEmpty() {
				return
			}
		}
	}
}

// dieIfEmpty ends the hub's life if no clients remain: it removes the hub
// from the Manager, then closes done to unblock any concurrent Register /
// Unregister. That order matters — once done is observable, a retrying
// GetOrCreate must already see the manager slot free (or replaced).
// Returns true if the caller (run) should return. Must only be called from
// within run().
func (h *Hub) dieIfEmpty() bool {
	if len(h.clients) > 0 {
		return false
	}
	h.manager.remove(h.tableID, h)
	h.out.close()
	close(h.done)
	return true
}

// Send puts a message that is part of a move into ctx's request's outbox, to go to every connected
// client with the rest of what the move says (outbox.go). A send with no request behind it is a
// stray: it goes out behind what the outbox holds, and a test can fail on it.
func (h *Hub) Send(ctx context.Context, msg []byte) {
	h.send(ctx, []entry{{msg: msg}})
}

// SendEvent marshals a WSMessage and calls Send. Marshalling errors are silently dropped (they
// indicate a bug in the caller, not a runtime error worth propagating).
func (h *Hub) SendEvent(ctx context.Context, eventType string, payload any) {
	msg, err := json.Marshal(model.WSMessage{Type: eventType, Payload: payload})
	if err != nil {
		return
	}
	h.Send(ctx, msg)
}

// SendChat sends a player's chat post, or an edit or delete of one: it goes out behind whatever the
// outbox holds, or at once if it holds nothing, and never keeps the outbox waiting. Only the three
// routes for a player's own words use it (TestChatIsSentOnlyByThePostRoutes).
func (h *Hub) SendChat(ctx context.Context, eventType string, payload any) {
	msg, err := json.Marshal(model.WSMessage{Type: eventType, Payload: payload})
	if err != nil {
		return
	}
	h.send(ctx, []entry{{msg: msg, chat: true}})
}

// send adds entries to the outbox, or to the transaction's held events when this is a held proxy.
func (h *Hub) send(ctx context.Context, entries []entry) {
	if h.held != nil {
		h.held.add(h.tableID, entries...)
		return
	}
	h.out.add(RequestFrom(ctx), entries)
}

// broadcastNow sends one frame to every client at once, past the outbox. It is for what skips it:
// typing and the drafts of a step being filled in, which each replace the last (Client.handleCommand).
func (h *Hub) broadcastNow(msg []byte) {
	h.enqueue(frameSet{msgs: [][]byte{msg}})
}

func (h *Hub) broadcastNowEvent(eventType string, payload any) {
	msg, err := json.Marshal(model.WSMessage{Type: eventType, Payload: payload})
	if err != nil {
		return
	}
	h.broadcastNow(msg)
}

// enqueue hands a frame set to the run loop. If its queue is full the set cannot be kept, and a
// move's news lost whole would leave pages wrong with nothing to tell them: the run loop is told to
// drop every client instead, so each reconnects and reads again.
func (h *Hub) enqueue(fs frameSet) {
	select {
	case h.broadcast <- fs:
	default:
		select {
		case h.overflow <- struct{}{}:
		default:
		}
	}
}

// noteStray records a send that has no live request behind it, for Manager.SetStrayHandler.
func (h *Hub) noteStray(label string, ended bool) {
	if h.manager == nil {
		return
	}
	h.manager.noteStray(label, ended)
}

// Register adds a client to the hub. Call before starting the client's
// pumps. Returns false if the hub shut down before the client could be
// added — the caller should fetch a fresh hub via GetOrCreate and retry.
func (h *Hub) Register(c *Client) bool {
	if h.held != nil {
		return false // a held proxy has no run loop; the caller retries and gets the real hub
	}
	select {
	case h.register <- c:
		return true
	case <-h.done:
		return false
	}
}

// Unregister removes a client from the hub. Called by the client's read pump
// on disconnect. A no-op if the hub already shut down (possible when the
// client was force-dropped for a full send buffer and its pumps unwound
// after the hub died).
func (h *Hub) Unregister(c *Client) {
	if h.held != nil {
		return
	}
	select {
	case h.unregister <- c:
	case <-h.done:
	}
}

// pushHeartbeat sends the heartbeat to every connected client. Must only be
// called from within run().
//
// A client whose send buffer is full is skipped, not dropped: the broadcast
// path already drops a client that falls that far behind, and a heartbeat is
// worth nothing to a client that is not reading. The hub runs only while it has
// clients, so an empty table costs no heartbeat at all.
func (h *Hub) pushHeartbeat() {
	for c := range h.clients {
		c.deliver(heartbeatSet)
	}
}

// pushPresence sends a fresh presence snapshot to every connected client.
// Must only be called from within run().
func (h *Hub) pushPresence() {
	members := make([]model.PresenceMember, 0, len(h.clients))
	for c := range h.clients {
		members = append(members, model.PresenceMember{
			ID:          c.player.ID,
			DisplayName: c.player.DisplayName,
			Online:      true,
		})
	}
	msg, err := json.Marshal(model.WSMessage{
		Type:    model.EventPresenceSnapshot,
		Payload: model.PresenceSnapshotPayload{Members: members},
	})
	if err != nil {
		return
	}
	for c := range h.clients {
		c.deliver([][]byte{msg})
	}
}

// ── Client ────────────────────────────────────────────────────────────────────

// Client is one connected browser tab. It has two goroutines: readPump (reads
// commands from the browser) and writePump (writes events to the browser).
type Client struct {
	hub    *Hub
	conn   *websocket.Conn
	player dbgen.Player
	// send holds one slot for each set of frames the hub fans out, so a move's whole message takes
	// one of messageBufferSize however many frames an old tab is sent for it.
	send chan [][]byte
	// batched is whether the page asked for a move's frames as one table.batch frame (the ws URL's
	// "batch=1"). Set before Register, read only by the hub's run loop.
	batched bool
	log     *slog.Logger
	// mu guards flat and closed: the hub's loop delivers while a test starts reading Outbox.
	mu     sync.Mutex
	flat   chan []byte
	closed bool
	// usedTakenAt is when this client's last report of use was taken. Only
	// readPump touches it.
	usedTakenAt time.Time
}

// NewClient constructs a Client. Call hub.Register(c) before calling c.Run().
func NewClient(h *Hub, conn *websocket.Conn, player dbgen.Player, logger *slog.Logger) *Client {
	return &Client{
		hub:    h,
		conn:   conn,
		player: player,
		send:   make(chan [][]byte, messageBufferSize),
		log:    logger.With("player_id", player.ID),
	}
}

// SetBatched says the client's page asked for a move's frames as one table.batch frame. Call it
// before Register.
func (c *Client) SetBatched(batched bool) { c.batched = batched }

// deliver queues a set of frames for the client's browser, and reports whether there was room. Only
// the hub's run loop calls it.
func (c *Client) deliver(set [][]byte) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.flat != nil {
		for _, msg := range set {
			select {
			case c.flat <- msg:
			default:
				return false
			}
		}
		return true
	}
	select {
	case c.send <- set:
		return true
	default:
		return false
	}
}

// close ends the client's queue: the write pump (or a test reading Outbox) sees it closed.
func (c *Client) close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.closed = true
	close(c.send)
	if c.flat != nil {
		close(c.flat)
	}
}

// Outbox exposes the frames queued for this client's browser, one at a time. Tests that
// register a client without a connection read broadcasts from it; production
// code never does (writePump owns the channel). The first call moves what is already queued
// across, in order, and from then on the hub writes frames straight to it. It must be the only
// reader of the client's queue.
func (c *Client) Outbox() <-chan []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.flat != nil {
		return c.flat
	}
	c.flat = make(chan []byte, messageBufferSize)
	for {
		select {
		case set, ok := <-c.send:
			if !ok {
				close(c.flat)
				return c.flat
			}
			for _, msg := range set {
				c.flat <- msg
			}
			continue
		default:
		}
		break
	}
	return c.flat
}

// Run starts the write pump in a goroutine and blocks on the read pump until
// the connection closes. This is the correct call pattern from an HTTP handler:
//
//	client := hub.NewClient(h, conn, player)
//	h.Register(client)
//	client.Run(r.Context()) // blocks until disconnected
func (c *Client) Run(ctx context.Context) {
	go c.writePump(ctx)
	c.readPump(ctx)
}

// readPump reads client → server commands until the connection closes.
func (c *Client) readPump(ctx context.Context) {
	defer c.hub.Unregister(c)

	for {
		_, data, err := c.conn.Read(ctx)
		if err != nil {
			return
		}
		c.handleCommand(data)
	}
}

// writePump drains c.send and writes messages to the WebSocket. It also
// sends periodic pings so idle connections survive intermediary proxies and
// so dead peers are noticed within ~pingInterval+pingTimeout.
func (c *Client) writePump(ctx context.Context) {
	pingTicker := time.NewTicker(pingInterval)
	defer pingTicker.Stop()

	for {
		select {
		case set, ok := <-c.send:
			if !ok {
				// Hub closed the channel — shut down cleanly.
				c.closeConn(ctx)
				return
			}
			for _, msg := range set {
				if err := c.conn.Write(ctx, websocket.MessageText, msg); err != nil {
					return
				}
			}
		case <-pingTicker.C:
			pingCtx, cancel := context.WithTimeout(ctx, pingTimeout)
			err := c.conn.Ping(pingCtx)
			cancel()
			if err != nil {
				// No pong in time (or ctx cancelled) — peer is gone. Closing
				// the connection unblocks readPump, which Unregisters us.
				_ = c.conn.Close(websocket.StatusGoingAway, "ping timeout")
				return
			}
		case <-ctx.Done():
			c.closeConn(ctx)
			return
		}
	}
}

// closeConn closes the connection with a normal closure and logs why it could not,
// unless the player had already gone. A closed tab leaves readPump to see the close
// frame first, so by the time this runs there is nothing left to close: the library
// answers net.ErrClosed, or the peer's own close status when its close frame
// crossed ours. A peer that ends its connection without a close frame (a browser
// killed, a proxy cutting the connection) answers io.EOF, ECONNRESET or EPIPE. All
// of these are an ordinary disconnect, matched on the error and never on its text.
// Anything not listed (a peer that never answers our close, which fails with
// context deadline exceeded; a malformed frame from the peer) is still an error.
func (c *Client) closeConn(ctx context.Context) {
	err := c.conn.Close(websocket.StatusNormalClosure, "")
	if err != nil && !alreadyClosed(err) {
		c.log.ErrorContext(ctx, "writePump: close connection", "error", err)
	}
}

// alreadyClosed reports whether err from Conn.Close says the player had already
// gone: net.ErrClosed, the status of a close frame the peer sent, or the peer's
// connection ending without one (io.EOF, ECONNRESET, or EPIPE when our close frame
// is written to a socket the peer has reset).
func alreadyClosed(err error) bool {
	return errors.Is(err, net.ErrClosed) ||
		errors.Is(err, io.EOF) ||
		errors.Is(err, syscall.ECONNRESET) ||
		errors.Is(err, syscall.EPIPE) ||
		websocket.CloseStatus(err) != -1
}

// handleCommand processes a message sent from the client (e.g. typing.start).
func (c *Client) handleCommand(data []byte) {
	var cmd struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(data, &cmd); err != nil {
		return
	}

	// An unknown type falls through the switch and is ignored: during a deploy an
	// old server hears from new pages, and the reverse.
	switch cmd.Type {
	case model.CmdTableUsed:
		c.handleTableUsed(data)
	case model.CmdTypingStart:
		// The payload is optional ({"type":"typing.start"} still works): it
		// only names the peer being written as. Relayed unchecked — it is
		// display-only, and the client shows the name only for a real peer in
		// the active scene. A payload that doesn't parse is treated as absent.
		var msg struct {
			Payload struct {
				SpeakingAsAssetID int64 `json:"speaking_as_asset_id"`
			} `json:"payload"`
		}
		_ = json.Unmarshal(data, &msg)
		c.hub.broadcastNowEvent(model.EventTypingUpdate, model.TypingUpdatePayload{
			PlayerID:          c.player.ID,
			DisplayName:       c.player.DisplayName,
			Typing:            true,
			SpeakingAsAssetID: msg.Payload.SpeakingAsAssetID,
		})
	case model.CmdTypingStop:
		c.hub.broadcastNowEvent(model.EventTypingUpdate, model.TypingUpdatePayload{
			PlayerID:    c.player.ID,
			DisplayName: c.player.DisplayName,
			Typing:      false,
		})
	case model.CmdSceneSetupDraft:
		// Ephemeral fan-out of the focus player's in-flight scene-setup
		// selections. We don't validate (it's a UI hint, not a state
		// change) but we do stamp PlayerID from the authenticated client
		// so peers can trust the source. Like every draft it goes to every
		// client, so it must never carry text that could become a secret; its
		// fields (holding, place, time, present peers, the scene idea shown
		// and the situation typed) are all public the moment the scene opens.
		var msg struct {
			Payload model.SceneSetupDraftPayload `json:"payload"`
		}
		if err := json.Unmarshal(data, &msg); err != nil {
			return
		}
		msg.Payload.PlayerID = c.player.ID
		c.hub.broadcastNowEvent(model.EventSceneSetupDraft, msg.Payload)
	case model.CmdPreparePlanDraft:
		// Ephemeral fan-out of the focus player's currently-highlighted
		// plan card. Like the scene-setup draft this is a UI hint, not a
		// state change; PlayerID is stamped from the authenticated client.
		// A draft goes to every client, so it must never carry text that could
		// become a secret: see redactPreparePlanDraft. The relay checks nothing
		// else about the sender (not the focus player, not the plan's state), so
		// for any other box that holds a secret's text (Clandestinely Liaise's
		// Secrets We Keep) the guard is the client never putting it in a draft,
		// and the e2e that listens to every socket's frames
		// (clandestinely_liaise_secret_text.spec.ts).
		var msg struct {
			Payload model.PreparePlanDraftPayload `json:"payload"`
		}
		if err := json.Unmarshal(data, &msg); err != nil {
			return
		}
		msg.Payload.PlayerID = c.player.ID
		redactPreparePlanDraft(&msg.Payload)
		c.hub.broadcastNowEvent(model.EventPreparePlanDraft, msg.Payload)
	}
}

// redactPreparePlanDraft strips from a draft whatever the table must not read before
// it is fanned out to every client. A draft is public the moment it is relayed: the
// watchers' read-only mirrors fill in from it as the focus player types.
//
// THE RULE: a draft must never carry text that could become a secret. Showing the words
// as they are typed is the least important thing a watcher's read-only screen does, and it
// must not cost anything else. A Spread Rumors rumor can be kept secret, and the box that
// says so can be ticked after the text is typed, by which time every watcher would already
// have read it. So the rumor's text is never part of its draft. That a secret exists, and
// which asset holds it, is public, so the flag and the holder pass. The text reaches the
// table when the plan is prepared. Every other plan's prep text is posted in full in
// plan.prepared at that moment, so its draft may carry it. A Make War or Clandestinely
// Liaise declaration is the exception the other way round: its notes are not secret, and
// the plan itself carries them to every client at declaration (EventPlanPrepared sends the
// whole plan, notes included), so a draft that carries them reveals nothing new. Their log
// line waits for the row, and after a fall-through the log never shows them at all.
//
// The current client never sends the text. This is the backstop for a tab still running the
// previous client after a deploy, which sent it with every draft, ticked or not, and for any
// client that does not play by the rules. A draft is a Spread Rumors one if it is labelled
// so OR carries a keep_secret key of any value: the previous client stamps plan_type when its
// 150ms send timer fires and keeps the old panel mounted while the next card's code loads,
// so a preparer who types a rumor and taps another card sends the text and the flag under
// the NEXT plan's label, and that plan's mirror copies `notes` into its box. Only Spread
// Rumors' panel sends keep_secret, and it always did, so the key marks the draft whatever
// the label says. Any value counts, since it is whatever the client's JSON said it was.
func redactPreparePlanDraft(p *model.PreparePlanDraftPayload) {
	if p.Prep == nil {
		return
	}
	_, hasFlag := p.Prep["keep_secret"]
	if p.PlanType == string(model.PlanSpreadRumors) || hasFlag {
		delete(p.Prep, "notes")
	}
}
