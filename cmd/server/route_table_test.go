package main

import (
	"flag"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	"uneasy/hub"
)

var updateRoutes = flag.Bool("update-routes", false, "rewrite testdata/routes_*.txt from the router as it is now")

var closureSuffix = regexp.MustCompile(`\.(func)?\d+$`)

// routeList is every route setupRouter serves, one line each:
//
//	METHOD /pattern | outer-middleware > ... > inner-middleware
//
// The middleware chain is part of the line because a route that loses a wrapper (the
// session lookup, the plan announcer, the body cap) serves the same path and still
// breaks the table. Sorted, because chi's tree order is not stable across runs.
func routeList(t *testing.T, r chi.Routes) []string {
	t.Helper()
	var lines []string
	err := chi.Walk(r, func(method, route string, _ http.Handler, mws ...func(http.Handler) http.Handler) error {
		names := make([]string, len(mws))
		for i, mw := range mws {
			name := runtime.FuncForPC(reflect.ValueOf(mw).Pointer()).Name()
			name = strings.ReplaceAll(name, "github.com/go-chi/chi/v5/middleware.", "chi.")
			name = strings.TrimPrefix(name, "uneasy/")
			// A closure is `Outer.func1`, or `Outer.1` once the compiler inlines Outer into
			// its caller, so the suffix depends on where the call sits. Drop it.
			names[i] = closureSuffix.ReplaceAllString(name, "")
		}
		lines = append(lines, method+" "+route+" | "+strings.Join(names, " > "))
		return nil
	})
	require.NoError(t, err)
	sort.Strings(lines)
	return lines
}

// TestRouteTable_MatchesRecordedList: the deployed route table is the one recorded in
// testdata. The lists were captured from setupRouter before the routes moved into
// handler.Mount, so a route dropped, added, renamed or re-wrapped by that move (or any
// later one) fails here. A deliberate change regenerates them:
//
//	go test ./cmd/server -run TestRouteTable -update-routes
//
// and the diff of testdata/ is then what the reviewer reads.
func TestRouteTable_MatchesRecordedList(t *testing.T) {
	for _, tc := range []struct {
		name    string
		devMode bool
		devEnv  string
	}{
		{name: "prod", devMode: false, devEnv: ""},
		{name: "dev", devMode: true, devEnv: "1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("UNEASY_DEV", tc.devEnv)
			r := setupRouter(slog.Default(), &db.Store{}, hub.NewManager(), tc.devMode, false, "", "", "", "", "")
			got := strings.Join(routeList(t, r), "\n") + "\n"
			path := filepath.Join("testdata", "routes_"+tc.name+".txt")
			if *updateRoutes {
				require.NoError(t, os.MkdirAll("testdata", 0o755))
				require.NoError(t, os.WriteFile(path, []byte(got), 0o644))
				return
			}
			want, err := os.ReadFile(path)
			require.NoError(t, err)
			require.Equal(t, string(want), got, "the route table differs from %s", path)
		})
	}
}

// The WebSocket is the one /api route that does not join the outbox: it sends nothing of a move's
// (the hub's typing and drafts skip the outbox by design, hub/outbox.go), and it must run outside
// every per-request middleware. Every other /api route, a GET too, goes through handler.JoinOutbox,
// which is outside the plan announcer: a route that bypassed it could send a move's messages one by
// one, or the announcer's news alone (ADR-010).
const webSocketRoute = "GET /api/tables/{id}/ws"

// routesMissingTheOutbox is the lines of routeList whose route sends outside the outbox: no
// JoinOutbox in its middleware, or JoinOutbox inside the plan announcer.
func routesMissingTheOutbox(lines []string) []string {
	var bad []string
	for _, line := range lines {
		route, chain, _ := strings.Cut(line, " | ")
		if !strings.Contains(route, " /api/") || route == webSocketRoute {
			continue
		}
		mws := strings.Split(chain, " > ")
		join, announce := -1, -1
		for i, mw := range mws {
			switch mw {
			case "handler.JoinOutbox":
				join = i
			case "handler.announcePlanChanges":
				announce = i
			}
		}
		if join < 0 || (announce >= 0 && announce < join) {
			bad = append(bad, route)
		}
	}
	return bad
}

func TestEveryAPIRouteJoinsTheOutbox(t *testing.T) {
	for _, devMode := range []bool{false, true} {
		t.Setenv("UNEASY_DEV", map[bool]string{false: "", true: "1"}[devMode])
		r := setupRouter(slog.Default(), &db.Store{}, hub.NewManager(), devMode, false, "", "", "", "", "")
		lines := routeList(t, r)
		require.NotEmpty(t, lines)
		require.Empty(t, routesMissingTheOutbox(lines), "these routes can send without going through the outbox")
	}

	// Each way a later session might get a route past it, by accident, fails.
	const base = "chi.RequestID > middleware.EnsureSession > chi.Timeout > middleware.BodyLimit"
	for name, line := range map[string]string{
		"a route outside the group":      "POST /api/new | chi.RequestID > middleware.EnsureSession",
		"no middleware at all":           "POST /api/new",
		"a GET that could send":          "GET /api/new | " + base + " > handler.announcePlanChanges",
		"inside the plan announcer":      "POST /api/new | " + base + " > handler.announcePlanChanges > handler.JoinOutbox",
		"another middleware by its name": "POST /api/new | " + base + " > handler.JoinOutboxForSome",
	} {
		require.Equal(t, []string{strings.Split(line, " | ")[0]}, routesMissingTheOutbox([]string{line}), name)
	}
	require.Empty(t, routesMissingTheOutbox(nil))
	require.Empty(t, routesMissingTheOutbox([]string{webSocketRoute + " | chi.RequestID > middleware.EnsureSession"}))
}
