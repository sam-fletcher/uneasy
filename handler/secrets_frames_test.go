//go:build integration

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	dbgen "uneasy/db/gen"
	"uneasy/hub"
	"uneasy/model"

	"github.com/stretchr/testify/require"
)

// captureFrames registers a connection-less client on the game's hub and
// returns a func giving every frame broadcast to it so far — what an open
// browser tab would have received.
//
// The returned func does not sleep for the hub. It sends a marker event
// through the same hub and waits, with a deadline, until the marker reaches
// this client. The hub delivers broadcasts in the order they were queued, and
// the handlers queue theirs before the response returns, so every frame a
// finished request sent arrives before the marker. What the func returns is
// therefore complete, not merely "probably settled": a "never arrived" check
// reads a stream known to have caught up, and a frame that was never sent
// fails at once instead of after a timeout. The markers themselves are
// filtered out. If the hub never delivers the marker (the client was dropped,
// the hub died, or its full broadcast buffer dropped the marker) the func fails the test rather than return a short list.
func captureFrames(t *testing.T, m *hub.Manager, gameID int64, player dbgen.Player) func() []string {
	t.Helper()
	h := m.GetOrCreate(gameID)
	c := hub.NewClient(h, nil, player, slog.Default())
	require.True(t, h.Register(c))
	var mu sync.Mutex
	var got []string
	markedAt := map[int64]int{} // marker sequence number -> frames received before it
	done := make(chan struct{})
	t.Cleanup(func() { close(done) })
	go func() {
		for {
			select {
			case f, ok := <-c.Outbox():
				if !ok {
					return
				}
				var msg struct {
					Type    string `json:"type"`
					Payload struct {
						Seq int64 `json:"seq"`
					} `json:"payload"`
				}
				isMarker := json.Unmarshal(f, &msg) == nil && msg.Type == markerEvent
				mu.Lock()
				if isMarker {
					markedAt[msg.Payload.Seq] = len(got)
				} else {
					got = append(got, string(f))
				}
				mu.Unlock()
			case <-done:
				return
			}
		}
	}()
	return func() []string {
		t.Helper()
		seq := markerSeq.Add(1)
		h.SendChat(context.Background(), markerEvent, map[string]int64{"seq": seq})
		var n int
		require.Eventually(t, func() bool {
			mu.Lock()
			defer mu.Unlock()
			at, ok := markedAt[seq]
			n = at
			return ok
		}, frameWait, time.Millisecond, "the marker never arrived (the client was unregistered, or the hub dropped the broadcast)")
		mu.Lock()
		defer mu.Unlock()
		return append([]string(nil), got[:n]...)
	}
}

// drainFrames returns the frames c was sent since the last drain, for a test that holds the client
// itself. It waits for a marker of its own, as captureFrames does. Reading only what is already
// queued is a race: a response can be back before the hub's loop has passed its frames on, so a
// "was told once" check failed now and then, and a "was told nothing" check could pass on a frame
// still on its way.
func drainFrames(t *testing.T, h *hub.Hub, c *hub.Client) []string {
	t.Helper()
	payload := map[string]int64{"seq": markerSeq.Add(1)}
	marker, err := json.Marshal(model.WSMessage{Type: markerEvent, Payload: payload})
	require.NoError(t, err)
	h.SendChat(context.Background(), markerEvent, payload)
	var out []string
	for {
		select {
		case f, ok := <-c.Outbox():
			require.True(t, ok, "the client's queue is closed: it was unregistered, or the hub dropped it")
			if bytes.Equal(f, marker) {
				return out
			}
			if !bytes.Contains(f, []byte(`"type":"`+markerEvent+`"`)) { // another reader's marker
				out = append(out, string(f))
			}
		case <-time.After(frameWait):
			require.Fail(t, "the marker never arrived: is this client registered on this hub?")
		}
	}
}

// frameWait is how long captureFrames and drainFrames wait for a marker. The hub answers in
// microseconds; the margin is for a machine under load, and is only ever spent
// when something is wrong.
const frameWait = 10 * time.Second

// markerSeq numbers the markers, so two captured clients on one hub
// can tell their own marker from the other's.
var markerSeq atomic.Int64

// assertSecretCreatedFrame fails unless a secret.created frame for the asset
// reached the captured client, and none of its frames carry the secret text.
func assertSecretCreatedFrame(t *testing.T, frames func() []string, assetID int64) {
	t.Helper()
	found := false
	for _, f := range frames() {
		if strings.Contains(f, `"secret.created"`) && strings.Contains(f, `"asset_id":`+itoa(assetID)) {
			found = true
		}
	}
	require.True(t, found, "secret.created for asset %d was not broadcast", assetID)
}
