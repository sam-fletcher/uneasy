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
