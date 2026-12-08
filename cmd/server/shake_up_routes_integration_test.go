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

// The Shake-Up's adjust and pass routes were replaced by sealed rounds (pick
// and withdraw, #281). A tab still on the old code gets a 404 on its next click
// and reloads, so the old paths must stay unrouted. The SPA fallback answers
// unknown non-API paths with a 200 index.html, so a bare status check could pass
// for the wrong reason: require chi's own bodies, as the asset routes test does.
func TestRemovedShakeUpRoutesAreNotMountedInProduction(t *testing.T) {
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

	// The table id is deliberately absent from the database.
	for _, path := range []string{
		"/api/tables/1/shake-up/adjust", // was ShakeUpAdjust, replaced by sealed rounds
		"/api/tables/1/shake-up/pass",   // was ShakeUpPass, replaced by sealed rounds
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, nil))
		notRouted := (w.Code == http.StatusNotFound && w.Body.String() == "404 page not found\n") ||
			(w.Code == http.StatusMethodNotAllowed && w.Body.Len() == 0)
		assert.True(t, notRouted, "POST %s should not be routed in production, got %d %q",
			path, w.Code, w.Body.String())
	}
}
