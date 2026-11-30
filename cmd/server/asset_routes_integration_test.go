//go:build integration

package main

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	"uneasy/hub"
)

// The asset routes nothing in the app calls were removed, and the fixtures
// tests still need moved behind UNEASY_DEV. Walk the production router (no
// dev routes, a real store) and require every removed path to refuse a POST:
// 404 when no route matches, 405 when the path exists for another method. The
// dev fixtures must refuse too, so a prod build can never seed a board.
func TestRemovedAssetRoutesAreNotMountedInProduction(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to run integration tests")
	}
	pool, err := pgxpool.New(context.Background(), url)
	require.NoError(t, err)
	t.Cleanup(pool.Close)
	require.NoError(t, db.RunMigrations(url))

	t.Setenv("UNEASY_DEV", "")
	r := setupRouter(slog.Default(), db.NewStore(pool), hub.NewManager(), false, false, "", "", "", "", "")

	// The ids are deliberately absent from the database. A mounted handler
	// would answer 404 "asset not found" and pass a bare status check, so
	// require chi's own bodies: "404 page not found" when no route matches, and
	// an empty 405 when the path exists for another method only.
	for _, path := range []string{
		"/api/tables/1/assets",       // was CreateAsset
		"/api/assets/1/leverage",     // was LeverageAsset
		"/api/assets/1/refresh",      // was RefreshAsset
		"/api/dev/tables/1/assets",   // dev fixture: must be off outside UNEASY_DEV=1
		"/api/dev/assets/1/leverage", // dev fixture: must be off outside UNEASY_DEV=1
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, nil))
		notRouted := (w.Code == http.StatusNotFound && w.Body.String() == "404 page not found\n") ||
			(w.Code == http.StatusMethodNotAllowed && w.Body.Len() == 0)
		assert.True(t, notRouted, "POST %s should not be routed in production, got %d %q",
			path, w.Code, w.Body.String())
	}
}
