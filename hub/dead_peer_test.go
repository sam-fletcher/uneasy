package hub

// The hub's liveness over a real WebSocket: writePump pings every pingInterval
// and gives the peer pingTimeout to answer, and a peer that stays silent is
// closed so readPump unwinds and the hub forgets it. A phone that drops off the
// network leaves a socket that looks open and never speaks again, so this is the
// path that keeps the presence list honest.
//
// The connection runs entirely inside the synctest bubble. httptest.NewTestServer
// serves over an in-memory network (a real loopback socket would never count as
// durably blocked, so synctest.Wait could not settle and the clock would not
// move), and the bubble's fake clock makes the 30s and 10s the real constants.

import (
	"context"
	"encoding/binary"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/coder/websocket"

	dbgen "uneasy/db/gen"
)

// closeHandshakeGrace is how long coder/websocket waits for a peer to answer our
// close frame before it gives up and closes the connection under it. It is the
// library's own constant (5s in Close), not ours: a peer too dead to answer pings
// is too dead to answer this either, so the hub forgets it this long after the
// close frame is sent.
const closeHandshakeGrace = 5 * time.Second

// wsServer starts the hub's WebSocket endpoint on the in-memory network: it does
// what handler.WebSocket does, minus the session. It returns the http client for
// the in-memory network and the URL to hit.
func wsServer(t *testing.T, m *Manager, accountID int64) (*http.Client, string) {
	t.Helper()
	srv := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Errorf("accept: %v", err)
			return
		}
		h := m.GetOrCreate(7)
		c := NewClient(
			h,
			conn,
			dbgen.Player{ID: 1, DisplayName: "p", AccountID: accountID},
			slog.New(slog.DiscardHandler),
		)
		if !h.Register(c) {
			t.Errorf("register failed")
			return
		}
		c.Run(r.Context())
	}))
	client := srv.Client() // starts the in-memory network
	return client, srv.URL
}

// rawFrame is one WebSocket frame as the server wrote it.
type rawFrame struct {
	opcode byte
	at     time.Duration // bubble time since the connection opened
}

const (
	opPing  = 0x9
	opClose = 0x8
)

// silentPeer opens a WebSocket by hand and then reads frames without ever
// answering one: no pong, no close reply. It is a peer whose network has gone.
// Every control frame it sees is sent on the returned channel with the time it
// arrived. It returns when the server closes the connection.
func silentPeer(t *testing.T, client *http.Client, url string) <-chan rawFrame {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Sec-WebSocket-Version", "13")
	req.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, ok := resp.Body.(io.ReadWriteCloser)
	if resp.StatusCode != http.StatusSwitchingProtocols || !ok {
		t.Fatalf("upgrade: status %d, body %T", resp.StatusCode, resp.Body)
	}

	// A test that fails midway leaves the connection open; hanging up lets the
	// server's goroutines and the hub unwind, so the failure is reported as the
	// test's own and not as the bubble's deadlock panic.
	t.Cleanup(func() { body.Close() })

	opened := time.Now()
	frames := make(chan rawFrame, 16)
	go func() {
		defer close(frames)
		defer body.Close()
		for {
			var head [2]byte
			if _, err := io.ReadFull(body, head[:]); err != nil {
				return
			}
			n := int(head[1] & 0x7f) // server frames are never masked
			switch n {
			case 126:
				var ext [2]byte
				if _, err := io.ReadFull(body, ext[:]); err != nil {
					return
				}
				n = int(binary.BigEndian.Uint16(ext[:]))
			case 127:
				return // no frame this test sends is that large
			}
			if _, err := io.CopyN(io.Discard, body, int64(n)); err != nil {
				return
			}
			if op := head[0] & 0x0f; op == opPing || op == opClose {
				frames <- rawFrame{opcode: op, at: time.Since(opened)}
			}
		}
	}()
	return frames
}

// next returns the next control frame the peer saw, or fails if it never comes.
func next(t *testing.T, frames <-chan rawFrame) rawFrame {
	t.Helper()
	synctest.Wait()
	select {
	case f, ok := <-frames:
		if !ok {
			t.Fatal("the connection closed without the frame the test expected")
		}
		return f
	default:
		t.Fatal("no frame has arrived yet")
		return rawFrame{}
	}
}

func TestSilentPeerIsDroppedAfterPingIntervalPlusTimeout(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		client, url := wsServer(t, m, 100)
		frames := silentPeer(t, client, url)
		opened := time.Now()
		synctest.Wait()
		if !m.IsAccountOnline(100) {
			t.Fatal("a connected peer never showed online")
		}

		// The server pings once the interval is up, to a peer that does not answer.
		time.Sleep(pingInterval - time.Nanosecond)
		synctest.Wait()
		select {
		case f := <-frames:
			t.Fatalf("a control frame (opcode %d) arrived before the ping interval was up", f.opcode)
		default:
		}
		time.Sleep(time.Nanosecond)
		if f := next(t, frames); f.opcode != opPing || f.at != pingInterval {
			t.Fatalf("first control frame = opcode %d at %v, want a ping at %v", f.opcode, f.at, pingInterval)
		}

		// Up to the last instant of the timeout the peer is still held: it may yet
		// answer, and a slow phone on a bad network must get the whole window.
		time.Sleep(pingTimeout - time.Nanosecond)
		synctest.Wait()
		select {
		case f := <-frames:
			t.Fatalf("a control frame (opcode %d) arrived before the ping timeout was up", f.opcode)
		default:
		}
		if !m.IsAccountOnline(100) {
			t.Fatal("the peer was dropped before the ping timeout was up")
		}

		// The instant the timeout is up the server closes the connection...
		time.Sleep(time.Nanosecond)
		if f := next(t, frames); f.opcode != opClose || f.at != pingInterval+pingTimeout {
			t.Fatalf("second control frame = opcode %d at %v, want a close at %v",
				f.opcode, f.at, pingInterval+pingTimeout)
		}
		// ...and, the peer never answering that either, forgets it once the close
		// handshake gives up. Until then the dead peer is still on the list.
		synctest.Wait()
		if !m.IsAccountOnline(100) {
			t.Fatal("the peer was forgotten before the close handshake gave up")
		}
		time.Sleep(closeHandshakeGrace)
		synctest.Wait()
		if m.IsAccountOnline(100) {
			t.Fatal("a silent peer is still online after the close handshake gave up")
		}
		if _, ok := m.Get(7); ok {
			t.Fatal("the hub outlived its only client")
		}
		if time.Since(opened) != pingInterval+pingTimeout+closeHandshakeGrace {
			t.Fatalf("teardown took %v", time.Since(opened))
		}
	})
}

// The other side of the boundary: a peer that answers its pings is never dropped,
// however many intervals go by. coder/websocket answers a ping for any peer that
// is reading, which is what a browser does on its own. (Not CloseRead: it closes
// the connection on the first data frame, and the server sends presence at once.)
func TestPeerThatAnswersPingsIsKept(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := NewManager()
		client, url := wsServer(t, m, 100)
		ctx, cancel := context.WithCancel(t.Context())
		conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(url, "http"),
			&websocket.DialOptions{HTTPClient: client})
		if err != nil {
			t.Fatal(err)
		}
		// Reading is what answers pings (and the server's frames: presence,
		// heartbeat) so a reader that discards is a browser tab that is awake.
		go func() {
			for {
				if _, _, err := conn.Read(ctx); err != nil {
					return
				}
			}
		}()
		opened := time.Now()
		synctest.Wait()

		for range 5 {
			time.Sleep(pingInterval + pingTimeout)
			synctest.Wait()
			if !m.IsAccountOnline(100) {
				t.Fatalf("an answering peer was dropped at %v", time.Since(opened))
			}
		}

		// A clean goodbye ends the connection at once, with no ping involved.
		if err := conn.Close(websocket.StatusNormalClosure, ""); err != nil {
			t.Fatal(err)
		}
		cancel()
		synctest.Wait()
		if m.IsAccountOnline(100) {
			t.Fatal("a peer that closed cleanly is still online")
		}
	})
}
