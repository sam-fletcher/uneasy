package handler

// The outbox's place in the handler (outbox.go, hub/outbox.go, ADR-010): the middleware leaves
// however a request ends, it closes outside the plan announcer, a send with no request behind it is
// seen, and only the post routes name themselves chat. hub/outbox_test.go holds the outbox itself
// to its rules; cmd/server/route_table_test.go holds every route to the middleware.

import (
	"context"
	"go/ast"
	"go/parser"
	"go/token"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
)

// batchedTable is a hub for table 7 with one page that asked for a move as one frame, so a test can
// tell "one message" from "two".
func batchedTable(t *testing.T) (*hub.Manager, *hub.Hub, *hub.Client) {
	t.Helper()
	m := hub.NewManager()
	h := m.GetOrCreate(7)
	c := hub.NewClient(h, nil, dbgen.Player{ID: 1, DisplayName: "p"}, slog.Default())
	c.SetBatched(true)
	require.True(t, h.Register(c))
	t.Cleanup(func() { h.Unregister(c) })
	return m, h, c
}

// received is the frames the page was sent, once nothing more has come for a quiet moment. The hub
// answers a registration with a presence frame and the heartbeat is the hub's own: both are left out.
func received(t *testing.T, c *hub.Client) []string {
	t.Helper()
	var out []string
	wait := 2 * time.Second
	for {
		select {
		case f := <-c.Outbox():
			s := string(f)
			if strings.Contains(s, `"presence.snapshot"`) || strings.Contains(s, `"heartbeat"`) {
				continue
			}
			out = append(out, s)
			wait = 150 * time.Millisecond
		case <-time.After(wait):
			return out
		}
	}
}

// serveAnnounced runs one plan-saving request through the outbox and the plan announcer, in the
// order outboxOutside says, and returns what the page was sent. The route says "plan.resolved"; the
// announcer, after the route has returned, says "plan.updated" and "row_state.changed".
func serveAnnounced(t *testing.T, outboxOutside bool) []string {
	t.Helper()
	_, h, c := batchedTable(t)
	announcer := announcePlanChanges(planAnnouncerSink{
		gameOf:       func(context.Context, int64) (int64, error) { return 7, nil },
		planUpdated:  func(ctx context.Context, _, _ int64) { h.SendEvent(ctx, "plan.updated", nil) },
		sendRowState: func(ctx context.Context, _ int64) { h.SendEvent(ctx, "row_state.changed", nil) },
	})
	r := chi.NewRouter()
	if outboxOutside {
		r.Use(JoinOutbox, announcer)
	} else {
		r.Use(announcer, JoinOutbox)
	}
	r.Post("/save", func(w http.ResponseWriter, req *http.Request) {
		h.SendEvent(req.Context(), "plan.resolved", nil)
		notePlanChanged(req.Context(), 99)
		w.WriteHeader(http.StatusOK)
	})
	r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/save", nil))
	return received(t, c)
}

// The announcer sends its news after the route has returned. An outbox that closed first would send
// the route's messages and then the announcer's alone, and the page could draw between them.
func TestOutboxClosesOutsideThePlanAnnouncer(t *testing.T) {
	t.Run("outside it, as Mount has it: one message", func(t *testing.T) {
		got := serveAnnounced(t, true)
		require.Len(t, got, 1, "the route's news and the announcer's must be one message: %v", got)
		require.Contains(t, got[0], "table.batch")
		resolved, updated, row := strings.Index(got[0], "plan.resolved"), strings.Index(got[0], "plan.updated"),
			strings.Index(got[0], "row_state.changed")
		require.True(t, resolved >= 0 && resolved < updated && updated < row, "in the order they were said: %s", got[0])
	})
	t.Run("inside it, the announcer's news goes alone: what this test is for", func(t *testing.T) {
		got := serveAnnounced(t, false)
		require.Greater(t, len(got), 1, "the announcer's news should have gone alone: %v", got)
	})
}

// The request leaves the outbox however it ends: an answer, a panic, a connection cut loose from
// its client. What it said goes out when it ends, never before.
func TestJoinOutboxLeavesHoweverTheRequestEnds(t *testing.T) {
	t.Run("a panic", func(t *testing.T) {
		_, h, c := batchedTable(t)
		r := chi.NewRouter()
		r.Use(JoinOutbox)
		r.Post("/y", func(w http.ResponseWriter, req *http.Request) {
			h.SendEvent(req.Context(), "before.panic", nil)
			h.SendEvent(req.Context(), "also", nil)
			panic("a handler that panics after it spoke")
		})
		require.Panics(t, func() {
			r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/y", nil))
		})
		got := received(t, c)
		require.Len(t, got, 1, "%v", got)
		require.Contains(t, got[0], "before.panic")
	})

	t.Run("an error answer", func(t *testing.T) {
		_, h, c := batchedTable(t)
		r := chi.NewRouter()
		r.Use(JoinOutbox)
		r.Post("/x", func(w http.ResponseWriter, req *http.Request) {
			h.SendEvent(req.Context(), "a", nil)
			h.SendEvent(req.Context(), "b", nil)
			http.Error(w, "refused", http.StatusConflict)
		})
		r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/x", nil))
		got := received(t, c)
		require.Len(t, got, 1, "%v", got)
	})

	t.Run("a dropped connection", func(t *testing.T) {
		_, h, c := batchedTable(t)
		gone := make(chan struct{})
		spoke := make(chan struct{})
		r := chi.NewRouter()
		r.Use(appMiddleware.MovesOutliveTheConnection, JoinOutbox)
		r.Post("/x", func(w http.ResponseWriter, req *http.Request) {
			h.SendEvent(req.Context(), "first", nil)
			close(spoke)
			<-gone // the client goes now; the move goes on
			if err := req.Context().Err(); err != nil {
				t.Errorf("a move must outlive its client, its context ended: %v", err)
			}
			h.SendEvent(req.Context(), "after.the.drop", nil)
		})
		clientCtx, drop := context.WithCancel(context.Background())
		defer drop()
		var wg sync.WaitGroup
		wg.Go(func() {
			r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(clientCtx, http.MethodPost, "/x", nil))
		})
		<-spoke
		drop()
		close(gone)
		wg.Wait()
		got := received(t, c)
		require.Len(t, got, 1, "a move cut loose from its client went out in pieces: %v", got)
		require.Contains(t, got[0], "first")
		require.Contains(t, got[0], "after.the.drop")
	})
}

// A route that sends with a context that is not its request's (context.Background(), a detached
// one) is a stray: the test harness fails on one. The bad route here is added on purpose, and the
// test fails if it is not seen.
func TestStrayRouteIsSeen(t *testing.T) {
	m, h, _ := batchedTable(t)
	var mu sync.Mutex
	var strays []string
	m.SetStrayHandler(func(site string, _ bool) {
		mu.Lock()
		defer mu.Unlock()
		strays = append(strays, site)
	})
	r := chi.NewRouter()
	r.Use(JoinOutbox)
	r.Post("/good", func(w http.ResponseWriter, req *http.Request) { h.SendEvent(req.Context(), "x", nil) })
	r.Post("/bad", func(w http.ResponseWriter, req *http.Request) { h.SendEvent(context.Background(), "x", nil) })
	r.Post("/chat", func(w http.ResponseWriter, req *http.Request) { h.SendChat(context.Background(), "x", nil) })

	for _, path := range []string{"/good", "/chat"} {
		r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, path, nil))
	}
	mu.Lock()
	require.Empty(t, strays, "a route that sends on its request's context, and chat, are not strays")
	mu.Unlock()

	r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/bad", nil))
	mu.Lock()
	defer mu.Unlock()
	require.Len(t, strays, 1, "a send with no request behind it must be seen")
	require.Contains(t, strays[0], "outbox_test.go", "it must name the code that sent")
}

// Only the three routes that write a player's own message (send, edit, delete) call themselves chat. A chat send goes past
// the rule that a move's messages are held, so a new one is a decision a reviewer must see: it is
// listed here, in the file and function it is in. SendChat is looked for as a value too, and the
// outbox's own entrance (hub.WithRequest) is made in one place only.
func TestChatIsSentOnlyByThePostRoutes(t *testing.T) {
	allowed := map[string]int{"posts.go": 3}
	require.Equal(t, allowed, chatSendersIn(t, nonTestSources(t)))

	// The guard sees each way a later session might do it by accident.
	for name, src := range map[string]string{
		"a call":               `package handler; func f(h *hub.Hub) { h.SendChat(ctx, "x", nil) }`,
		"a method value":       `package handler; func f(h *hub.Hub) { send := h.SendChat; send(ctx, "x", nil) }`,
		"through a helper":     `package handler; func chat(h *hub.Hub) func(context.Context, string, any) { return h.SendChat }`,
		"in a closure":         `package handler; func f(h *hub.Hub) { func() { h.SendChat(ctx, "x", nil) }() }`,
		"a second request":     `package handler; func f(ctx context.Context) { hub.WithRequest(ctx) }`,
		"a request as a value": `package handler; var mk = hub.WithRequest`,
	} {
		t.Run(name, func(t *testing.T) {
			got := chatSendersIn(t, map[string]string{"other.go": src})
			require.Equal(t, 1, got["other.go"], "the guard missed %s", name)
		})
	}
	require.Empty(t, chatSendersIn(t, map[string]string{}), "no sources, no senders")
}

// chatSendersIn counts, for each file, the uses of the chat entrance and of hub.WithRequest, except
// handler/outbox.go's own.
func chatSendersIn(t *testing.T, sources map[string]string) map[string]int {
	t.Helper()
	out := map[string]int{}
	fset := token.NewFileSet()
	names := make([]string, 0, len(sources))
	for n := range sources {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, name := range names {
		if name == "outbox.go" {
			continue
		}
		f, err := parser.ParseFile(fset, name, sources[name], 0)
		require.NoError(t, err, name)
		ast.Inspect(f, func(n ast.Node) bool {
			if sel, ok := n.(*ast.SelectorExpr); ok && (sel.Sel.Name == "SendChat" || sel.Sel.Name == "WithRequest") {
				out[name]++
			}
			return true
		})
	}
	return out
}

func nonTestSources(t *testing.T) map[string]string {
	t.Helper()
	files, err := filepath.Glob("*.go")
	require.NoError(t, err)
	out := map[string]string{}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, err := os.ReadFile(f)
		require.NoError(t, err)
		out[f] = string(b)
	}
	return out
}
