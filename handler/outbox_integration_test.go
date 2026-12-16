//go:build integration

package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/hub"
)

// A real move reaches a page that asked for the new form as ONE table.batch frame, and an old tab,
// which didn't, as the same messages one after another: nothing a move says reaches anyone in a form
// or an order the other lacks (ADR-010: "every change still reaches everyone it should, in the new
// form and in an old tab's"). The move is a main-character swap, which says several things.
func TestAMoveReachesANewPageAsOneFrameAndAnOldTabAsTheSameMessages(t *testing.T) {
	h := newAssetHarness(t, 3)
	_, spare := h.mcSwapFixture("loyal, for now", "tired")

	newPage := connectGameWSBatched(t, h.router, h.tg.Game.ID, h.tokens[1])
	oldTab := connectGameWS(t, h.router, h.tg.Game.ID, h.tokens[2])

	code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
		map[string]any{"is_main_character": true, "tear_position": 2})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	h.sendMarker()

	fromNewPage := newPage.framesUntilMarker(t)
	fromOldTab := oldTab.framesUntilMarker(t)
	require.Greater(t, len(fromNewPage), 1, "a swap says several things, or this test shows nothing")
	require.EqualValues(t, 1, newPage.batches.Load(), "a move reaches a page that asked for the new form as one frame")
	require.Zero(t, oldTab.batches.Load(), "an old tab never asks for it, and is never sent it")

	require.Len(t, fromOldTab, len(fromNewPage))
	for i := range fromNewPage {
		require.Equal(t, fromNewPage[i].Type, fromOldTab[i].Type, "message %d", i)
		require.JSONEq(t, mustJSON(t, fromNewPage[i].Payload), mustJSON(t, fromOldTab[i].Payload), "message %d", i)
	}
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	require.NoError(t, err)
	return string(b)
}

// The harness that fails the run on a send outside the outbox must see every way a route does it:
// a goroutine that outlives its request (30ms after it ended here, with nothing in flight any more),
// and a send on a context that is not the request's. A test calling code directly, with no request
// running, is not a stray. The bad routes are planted on purpose; the check fails if it misses one.
func TestHarnessSeesALateSendAndAContextlessSend(t *testing.T) {
	m := hub.NewManager()
	h := m.GetOrCreate(7)
	c := hub.NewClient(h, nil, dbgen.Player{ID: 1, DisplayName: "p"}, slog.Default())
	require.True(t, h.Register(c))
	t.Cleanup(func() { h.Unregister(c) })

	var mu sync.Mutex
	var strays []string
	r := chi.NewRouter()
	r.Use(countMountedRequestsInto(m, func(site string) {
		mu.Lock()
		defer mu.Unlock()
		strays = append(strays, site)
	}))
	r.Use(JoinOutbox)
	r.Post("/good", func(w http.ResponseWriter, req *http.Request) { h.SendEvent(req.Context(), "x", nil) })
	r.Post("/late", func(w http.ResponseWriter, req *http.Request) {
		ctx := req.Context()
		go func() {
			time.Sleep(30 * time.Millisecond) // the request has ended, and nothing is in flight
			h.SendEvent(ctx, "late", nil)
		}()
	})
	r.Post("/contextless", func(w http.ResponseWriter, req *http.Request) {
		h.SendEvent(context.Background(), "contextless", nil)
	})
	got := func() []string {
		mu.Lock()
		defer mu.Unlock()
		return append([]string(nil), strays...)
	}
	post := func(path string) {
		r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, path, nil))
	}

	post("/good")
	h.SendEvent(context.Background(), "test.direct", nil) // a test calling code directly, nothing running
	require.Empty(t, got(), "a route on its request's context, and a direct call, are not strays")

	post("/contextless")
	require.Len(t, got(), 1, "a send on a context that is not the request's, from a running request")
	require.Contains(t, got()[0], "no request on the context")

	post("/late")
	require.Eventually(t, func() bool { return len(got()) == 2 }, 2*time.Second, 10*time.Millisecond,
		"a send from a goroutine that outlived its request must be seen, with nothing in flight")
	require.Contains(t, got()[1], "request POST /late had already ended")
}
