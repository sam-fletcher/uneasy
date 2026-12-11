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

// The book's step 6, where the top player orders the players with nothing on a track, is gone, but a
// tab left open across the deploy can still post its route. It must answer with the handler's own
// 410 and its message, through the production router. Dropping the line from setupRouter would
// leave the single-page fallback, which answers an unknown path with a 200 and a page, so the check
// is the status, the JSON and the words, not "not a 500".
func TestPlaceSetAsidesRouteAnswers410ThroughTheProductionRouter(t *testing.T) {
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

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/tables/1/prologue/place-set-asides", nil))
	assert.Equal(t, http.StatusGone, w.Code)
	assert.Contains(t, w.Body.String(), "set automatically")
	assert.Contains(t, w.Header().Get("Content-Type"), "application/json")
}

// The points rank the Prologue, so nothing is declared or spent any more: the committed-hearts and
// done routes and the ranking-state read are gone. A tab left open across the deploy gets chi's own
// 404 on them and reloads. The single-page fallback answers an unknown non-API path with a 200, and
// a POST to a route that exists only as a GET is a 405, so a bare "not 200" would pass for the wrong
// reason: each answer must be chi's own 404 body, through the production router, as the Shake-Up's
// removed routes are checked.
func TestRemovedPrologueRoutesAreNotMountedInProduction(t *testing.T) {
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

	for _, c := range []struct{ method, path string }{
		{http.MethodPost, "/api/tables/1/prologue/committed-hearts"},
		{http.MethodPost, "/api/tables/1/prologue/done"},
		{http.MethodGet, "/api/tables/1/prologue/ranking-state"},
	} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(c.method, c.path, nil))
		assert.Equal(t, http.StatusNotFound, w.Code, "%s %s", c.method, c.path)
		assert.Equal(t, "404 page not found\n", w.Body.String(), "%s %s", c.method, c.path)
	}
}
