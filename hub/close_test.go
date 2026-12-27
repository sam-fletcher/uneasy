package hub

// What Conn.Close answers when the player has already gone, over a real socket, and
// that writePump says nothing about it. The probes in these tests are the
// evidence for alreadyClosed: they close a real connection each way a tab or a
// network can, and read what coder/websocket returns.

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
)

// closeAfter dials a real server whose handler runs serve on the accepted
// connection, lets peer act on the dialled end, and returns what serve's call
// returned.
func closeAfter(t *testing.T, serve func(conn *websocket.Conn) error, peer func(c *websocket.Conn)) error {
	t.Helper()
	result := make(chan error, 1)
	accepted := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			result <- err
			return
		}
		close(accepted)
		result <- serve(conn)
	}))
	t.Cleanup(srv.Close)

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	t.Cleanup(cancel)
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = c.CloseNow() })
	<-accepted
	peer(c)

	select {
	case err := <-result:
		return err
	case <-ctx.Done():
		t.Fatal("the server never finished closing")
		return nil
	}
}

// readThenClose is a server that reads until the peer is gone, as readPump does,
// and then closes, as writePump does.
func readThenClose(conn *websocket.Conn) error {
	_, _, _ = conn.Read(context.Background())
	return conn.Close(websocket.StatusNormalClosure, "")
}

func TestCloseAnswersNetErrClosedAfterThePeerClosed(t *testing.T) {
	// A tab closed: the peer sent a close frame, readPump saw it, and writePump closes
	// a connection that is already closing.
	err := closeAfter(t, readThenClose, func(c *websocket.Conn) {
		require.NoError(t, c.Close(websocket.StatusNormalClosure, ""))
	})
	require.Error(t, err)
	require.ErrorIs(t, err, net.ErrClosed)
	assert.True(t, alreadyClosed(err))
}

func TestCloseAnswersThePeersStatusWhenItsCloseFrameCrossedOurs(t *testing.T) {
	// A browser leaving a page says StatusGoingAway. When that frame arrives while
	// we are closing with a normal closure, Close returns it as the error.
	err := closeAfter(t, func(conn *websocket.Conn) error {
		time.Sleep(100 * time.Millisecond) // the peer's close frame is in flight
		return conn.Close(websocket.StatusNormalClosure, "")
	}, func(c *websocket.Conn) {
		go func() { _ = c.Close(websocket.StatusGoingAway, "") }()
	})
	require.Error(t, err)
	assert.Equal(t, websocket.StatusGoingAway, websocket.CloseStatus(err))
	assert.True(t, alreadyClosed(err))
}

func TestCloseOfALiveConnectionIsNotAnError(t *testing.T) {
	err := closeAfter(t, func(conn *websocket.Conn) error {
		return conn.Close(websocket.StatusNormalClosure, "")
	}, func(c *websocket.Conn) { _, _, _ = c.Read(t.Context()) })
	assert.NoError(t, err)
}

func TestCloseAfterAnAbruptDropIsAnOrdinaryDisconnect(t *testing.T) {
	// The peer closed its TCP connection without sending a close frame: Close fails
	// reading the frame header (io.EOF). That is still a player leaving, not an error.
	err := closeAfter(t, readThenClose, func(c *websocket.Conn) { _ = c.CloseNow() })
	require.Error(t, err)
	assert.True(t, alreadyClosed(err), "got %v", err)
}

func TestAlreadyClosedMatchesTheErrorAndNeverItsText(t *testing.T) {
	assert.True(t, alreadyClosed(net.ErrClosed))
	assert.True(t, alreadyClosed(fmt.Errorf("failed to close WebSocket: %w", net.ErrClosed)))
	assert.True(t, alreadyClosed(websocket.CloseError{Code: websocket.StatusGoingAway}))
	assert.True(t, alreadyClosed(io.EOF))
	assert.True(t, alreadyClosed(fmt.Errorf("failed to close WebSocket: %w", io.EOF)))
	assert.True(t, alreadyClosed(&net.OpError{Op: "read", Net: "tcp", Err: syscall.ECONNRESET}))
	assert.True(t, alreadyClosed(&net.OpError{Op: "write", Net: "tcp", Err: syscall.EPIPE}))
	// Not listed, so still errors: a deadline (a peer that never answers our close),
	// an unexpected EOF, and a message that only shares the words of net.ErrClosed's text.
	assert.False(t, alreadyClosed(context.DeadlineExceeded))
	assert.False(t, alreadyClosed(io.ErrUnexpectedEOF))
	assert.False(t, alreadyClosed(errors.New("use of closed network connection")))
}

// closeAfterRaw is closeAfter for a peer that answers in bytes: after the handshake
// it gets the raw TCP connection, so it can send frames no client library would.
func closeAfterRaw(
	t *testing.T,
	serve func(conn *websocket.Conn) error,
	peer func(nc net.Conn, br *bufio.Reader),
) error {
	t.Helper()
	result := make(chan error, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			result <- err
			return
		}
		result <- serve(conn)
	}))
	t.Cleanup(srv.Close)

	nc, err := net.Dial("tcp", srv.Listener.Addr().String())
	require.NoError(t, err)
	t.Cleanup(func() { _ = nc.Close() })
	_, err = io.WriteString(nc, "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\n"+
		"Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
	require.NoError(t, err)
	br := bufio.NewReader(nc)
	resp, err := http.ReadResponse(br, nil)
	require.NoError(t, err)
	require.Equal(t, http.StatusSwitchingProtocols, resp.StatusCode)
	_ = resp.Body.Close()

	peer(nc, br)

	select {
	case err := <-result:
		return err
	case <-time.After(10 * time.Second):
		t.Fatal("the server never finished closing")
		return nil
	}
}

func TestCloseErrorThatIsNoDisconnectIsLoggedAsAnError(t *testing.T) {
	// Our close frame goes out, and the peer answers with a masked frame whose opcode
	// is reserved, which no client may send. Close fails with that, which is neither a
	// disconnect nor a close status, so closeConn must still log it at ERROR.
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	err := closeAfterRaw(t, func(conn *websocket.Conn) error {
		c := NewClient(NewManager().GetOrCreate(7), conn, dbgen.Player{ID: 1, DisplayName: "p", AccountID: 1}, logger)
		c.closeConn(context.Background())
		return nil
	}, func(nc net.Conn, br *bufio.Reader) {
		closeFrame := make([]byte, 4) // FIN and opcode 8, then the two-byte status
		_, err := io.ReadFull(br, closeFrame)
		require.NoError(t, err)
		require.Equal(t, byte(0x88), closeFrame[0])
		_, err = nc.Write([]byte{0x83, 0x80, 0, 0, 0, 0}) // FIN, opcode 3, masked, empty
		require.NoError(t, err)
	})
	require.NoError(t, err)
	assert.Contains(t, logs.String(), "level=ERROR")
	assert.Contains(t, logs.String(), "writePump: close connection")
}

// logOf runs writePump on a connection whose peer then acts, and returns what the
// client logged.
func logOf(t *testing.T, peer func(c *websocket.Conn)) string {
	t.Helper()
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	m := NewManager()
	err := closeAfterPumps(t, m, logger, peer)
	require.NoError(t, err)
	return logs.String()
}

// closeAfterPumps registers a client on a real connection and runs both pumps to the
// end, as handler.WebSocket does, returning when writePump has finished.
func closeAfterPumps(t *testing.T, m *Manager, logger *slog.Logger, peer func(c *websocket.Conn)) error {
	t.Helper()
	return closeAfter(t, func(conn *websocket.Conn) error {
		h := m.GetOrCreate(7)
		c := NewClient(h, conn, dbgen.Player{ID: 1, DisplayName: "p", AccountID: 1}, logger)
		if !h.Register(c) {
			return errors.New("register failed")
		}
		go c.readPump(context.Background())
		c.writePump(context.Background())
		return nil
	}, func(c *websocket.Conn) {
		// Registering queues a presence snapshot. Taking it first leaves writePump idle,
		// so the close below reaches it through the hub closing its channel, the path
		// that closes the connection; a snapshot still unwritten would instead fail
		// its write on the closed socket and return without closing anything.
		_, _, err := c.Read(t.Context())
		require.NoError(t, err)
		peer(c)
	})
}

func TestWritePumpSaysNothingWhenThePlayerClosedTheTab(t *testing.T) {
	logs := logOf(t, func(c *websocket.Conn) {
		require.NoError(t, c.Close(websocket.StatusNormalClosure, ""))
	})
	assert.NotContains(t, logs, "level=ERROR")
	assert.NotContains(t, logs, "close connection")
}

func TestWritePumpSaysNothingWhenThePlayerDroppedWithoutAClose(t *testing.T) {
	logs := logOf(t, func(c *websocket.Conn) { _ = c.CloseNow() })
	assert.NotContains(t, logs, "level=ERROR")
	assert.NotContains(t, logs, "close connection")
}

// writePump's other way out: the server's context ends (the handler is returning)
// after the peer has already gone. The close that follows must be as quiet as the
// one after the hub closes the channel.
func TestWritePumpSaysNothingWhenItsContextEndsAfterThePlayerLeft(t *testing.T) {
	var logs bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	err := closeAfter(t, func(conn *websocket.Conn) error {
		ctx, cancel := context.WithCancel(context.Background())
		c := NewClient(NewManager().GetOrCreate(7), conn, dbgen.Player{ID: 1, DisplayName: "p", AccountID: 1}, logger)
		_, _, _ = conn.Read(ctx) // the peer's close frame, as readPump would see it
		cancel()
		c.writePump(ctx)
		return nil
	}, func(c *websocket.Conn) {
		require.NoError(t, c.Close(websocket.StatusNormalClosure, ""))
	})
	require.NoError(t, err)
	assert.NotContains(t, logs.String(), "level=ERROR")
}
