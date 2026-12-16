//go:build integration

package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// These tests pin what the festivity routes tell a connected table, and when.
// The race tests prove the database edits; nothing there would notice if
// hfRunLocked handed its closure the real hub manager (events before the commit)
// or released the held events after a rollback.

// wsClient is a connected table client: a real WebSocket to the harness's router.
// Frames arrive on a channel; the heartbeat and presence frames the hub adds on
// its own are dropped. connectTableWS returns only once the hub has registered
// the client, so a broadcast sent afterwards cannot miss it.
type wsClient struct {
	frames <-chan model.WSMessage
	// batches counts the table.batch frames the client was sent (a client that asked for them,
	// connectGameWSBatched). Each is unpacked into frames, in order, as the page does.
	batches *atomic.Int32
}

func connectTableWS(t *testing.T, h *planLifecycle, playerIdx int) *wsClient {
	t.Helper()
	return connectGameWS(t, h.router, h.tg.Game.ID, h.tokens[playerIdx])
}

// connectGameWS is connectTableWS for any harness: a router that serves /api/tables/{id}/ws, the
// game, and one player's session token. The Shake-Up harness uses it as well, so none of them
// carries a copy of the registration wait below.
func connectGameWS(t *testing.T, router http.Handler, gameID int64, token string) *wsClient {
	t.Helper()
	return dialGameWS(t, router, gameID, token, "")
}

// connectGameWSBatched is connectGameWS for a page that asks for a move's messages as one
// table.batch frame, as the current page does. The frames it unpacks are what an old tab is sent.
func connectGameWSBatched(t *testing.T, router http.Handler, gameID int64, token string) *wsClient {
	t.Helper()
	return dialGameWS(t, router, gameID, token, "?"+model.WSBatchParam+"=1")
}

func dialGameWS(t *testing.T, router http.Handler, gameID int64, token, query string) *wsClient {
	t.Helper()
	batches := &atomic.Int32{}
	srv := httptest.NewServer(router)
	ctx, cancel := context.WithCancel(context.Background())
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+
		"/api/tables/"+itoa(gameID)+"/ws"+query, &websocket.DialOptions{
		HTTPHeader: http.Header{"Cookie": []string{"player_token=" + token}},
	})
	require.NoError(t, err)
	out := make(chan model.WSMessage, 256)
	registered := make(chan struct{})
	go func() {
		defer close(out)
		var once sync.Once
		for {
			_, b, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var m model.WSMessage
			if json.Unmarshal(b, &m) != nil {
				continue
			}
			if m.Type == model.EventPresenceSnapshot {
				once.Do(func() { close(registered) })
			}
			if m.Type == model.EventHeartbeat || strings.HasPrefix(m.Type, "presence") {
				continue
			}
			if m.Type == model.EventTableBatch {
				batches.Add(1)
				var batch struct {
					Payload struct {
						Events []model.WSMessage `json:"events"`
					} `json:"payload"`
				}
				if json.Unmarshal(b, &batch) != nil {
					continue
				}
				for _, e := range batch.Payload.Events {
					out <- e
				}
				continue
			}
			out <- m
		}
	}()
	t.Cleanup(func() {
		cancel()
		_ = conn.CloseNow()
		srv.Close()
	})
	// Dial returns once the handshake is answered, which is before the server
	// has registered this client with the hub. A marker broadcast in that gap
	// goes to nobody, and the test then waits for it until its timeout (CI run
	// 47047282774). The hub pushes a presence snapshot the moment it registers
	// the client, so that frame is the signal that broadcasts now reach us.
	select {
	case <-registered:
	case <-time.After(10 * time.Second):
		t.Fatal("the hub never registered the client (no presence snapshot)")
	}
	return &wsClient{frames: out, batches: batches}
}

// markerEvent is sent straight through the hub, so a frame that was wrongly sent
// earlier arrives before it.
const markerEvent = "test.marker"

// types reads frames until the marker and returns their types in order.
func (c *wsClient) typesUntilMarker(t *testing.T) []string {
	t.Helper()
	var got []string
	for _, m := range c.framesUntilMarker(t) {
		got = append(got, m.Type)
	}
	return got
}

// framesUntilMarker reads frames until the marker and returns them, payloads included.
func (c *wsClient) framesUntilMarker(t *testing.T) []model.WSMessage {
	t.Helper()
	var got []model.WSMessage
	timeout := time.After(10 * time.Second)
	for {
		select {
		case m, ok := <-c.frames:
			require.True(t, ok, "the socket closed before the marker")
			if m.Type == markerEvent {
				return got
			}
			got = append(got, m)
		case <-timeout:
			t.Fatalf("no marker after %d frames", len(got))
		}
	}
}

func sendMarker(h *planLifecycle) {
	hub := h.manager.GetOrCreate(h.tg.Game.ID)
	hub.SendChat(context.Background(), markerEvent, nil)
}

// A failed end-event rolls back its first arrival, its lapse log row and its
// resolution, and must tell the table none of it. (The same setup as
// TestHostFestivity_EndEventThatFailsHalfwayRollsBackWhole.)
func TestHostFestivity_FailedEndEventAnnouncesNothing(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	hfStageUnsettleableCentre(t, h, plan.ID, hostIdx)
	watcher := connectTableWS(t, h, (hostIdx+1)%2)
	// Whatever the hub sent on connecting is behind the first marker.
	sendMarker(h)
	watcher.typesUntilMarker(t)

	code, _ := postConcurrently(h, hostIdx, hfPath(plan.ID, "end-event"), nil)
	require.Equal(t, http.StatusInternalServerError, code, "the settle failed")
	sendMarker(h)

	assert.Empty(t, watcher.typesUntilMarker(t), "a rolled-back request announces nothing to the table")
}

// A route's helper events must reach the table only once the transaction has
// committed. The database is made to hold the commit for half a second (a
// deferred trigger on the rumors table), so an event sent while the transaction
// was open arrives long before its rows exist. The first event is checked against
// what another connection can read at the moment it arrives.
func TestHostFestivity_HelperEventsArriveOnlyAfterTheCommit(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	watcher := connectTableWS(t, h, (hostIdx+1)%3)
	sendMarker(h)
	watcher.typesUntilMarker(t)

	for _, stmt := range []string{
		`CREATE FUNCTION slow_commit_probe() RETURNS trigger LANGUAGE plpgsql AS
			$$ BEGIN PERFORM pg_sleep(0.6); RETURN NULL; END $$`,
		`CREATE CONSTRAINT TRIGGER slow_commit_probe AFTER INSERT ON rumors
			DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION slow_commit_probe()`,
	} {
		_, err := h.pool.Exec(ctx, stmt)
		require.NoError(t, err)
	}
	t.Cleanup(func() {
		_, _ = h.pool.Exec(ctx, "DROP TRIGGER IF EXISTS slow_commit_probe ON rumors")
		_, _ = h.pool.Exec(ctx, "DROP FUNCTION IF EXISTS slow_commit_probe()")
	})

	done := make(chan raceResult, 1)
	go func() {
		code, body := hfRumorMakeCall(h, hostIdx, plan.ID, "a whisper")()
		done <- raceResult{code, body}
	}()

	var first model.WSMessage
	select {
	case first = <-watcher.frames:
	case <-time.After(10 * time.Second):
		t.Fatal("the table was told nothing")
	}
	// The rumor and its log line are the transaction's own writes: when the first
	// word of them reaches a client, both must already be readable elsewhere.
	assert.Equal(t, 1, hfRumorCount(t, h), "the first event (%s) arrived before the commit", first.Type)
	assert.Contains(t, hfAllLogBodies(t, h), "spread a new rumor", "the log line was committed when it was announced")
	res := <-done
	require.Equal(t, http.StatusOK, res.code, "%v", res.body)

	sendMarker(h)
	types := append([]string{first.Type}, watcher.typesUntilMarker(t)...)
	assert.Contains(t, types, model.EventRumorCreated, "the held rumor event is sent after the commit")
	assert.Contains(t, types, model.EventScenePostCreated, "so is the log line's")
}
