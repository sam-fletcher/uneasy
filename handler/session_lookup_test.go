package handler

// A session that can't be read is not a player who is signed out. These run
// against a closed pool, so every read really fails, with no database needed.

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
)

// failedReadBody is what a player reads when the server couldn't read: the
// client's own words for a 500, so no database detail and nothing new.
const failedReadBody = `{"error":"The server had a problem. Try again in a moment."}`

// deadRouter is the deployed route table over a pool that is already closed.
func deadRouter(t *testing.T) *chi.Mux {
	t.Helper()
	pool, err := pgxpool.New(context.Background(), "postgres://nobody@127.0.0.1:1/none")
	require.NoError(t, err)
	pool.Close()
	r := chi.NewRouter()
	Mount(r, RouteConfig{Store: db.NewStore(pool), Manager: hub.NewManager()})
	return r
}

func signedInRequest(ctx context.Context, method, path, body string) *http.Request {
	req := httptest.NewRequestWithContext(ctx, method, path, strings.NewReader(body))
	req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: "a-saved-session"})
	return req
}

func TestSessionLookupFails_AccountRoutesAnswer500(t *testing.T) {
	r := deadRouter(t)
	// One route for each way a handler asks who is signed in.
	routes := []struct{ method, path, body string }{
		{http.MethodGet, "/api/accounts/me", ""},
		{http.MethodPatch, "/api/accounts/me", `{}`},
		{http.MethodGet, "/api/accounts/me/tables", ""},
		{http.MethodPost, "/api/tables", ""},
		{http.MethodPost, "/api/tables/join", `{"join_code":"ABCDEF"}`},
		{http.MethodGet, "/api/tables/1/state", ""},
		{http.MethodPost, "/api/tables/1/activity", `{}`},
		{http.MethodGet, "/api/tables/1/ws", ""},
		{http.MethodGet, "/api/passkeys", ""},
		{http.MethodPost, "/api/passkeys/register/begin", ""},
		{http.MethodPost, "/api/passkeys/register/finish", `{}`},
		{http.MethodDelete, "/api/passkeys/1", ""},
		{http.MethodPost, "/api/push-subscriptions", `{}`},
		{http.MethodDelete, "/api/push-subscriptions", `{}`},
		{http.MethodPost, "/api/push-subscriptions/test", `{}`},
		{http.MethodPost, "/api/feedback", `{"body":"hello"}`},
		{http.MethodPost, "/api/render-crashes", `{}`},
	}
	for _, route := range routes {
		t.Run(route.method+" "+route.path, func(t *testing.T) {
			w := httptest.NewRecorder()
			r.ServeHTTP(w, signedInRequest(t.Context(), route.method, route.path, route.body))
			assert.Equal(t, http.StatusInternalServerError, w.Code)
			assert.JSONEq(t, failedReadBody, w.Body.String())
		})
	}
}

func TestSessionLookupFails_PublicRouteStillAnswers(t *testing.T) {
	w := httptest.NewRecorder()
	deadRouter(t).ServeHTTP(w, signedInRequest(t.Context(), http.MethodDelete, "/api/sessions", ""))
	assert.Equal(t, http.StatusNoContent, w.Code, "logging out needs no session read")
}

func TestSessionLookup_NoCookieIsStillSignedOut(t *testing.T) {
	w := httptest.NewRecorder()
	req := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/api/accounts/me", http.NoBody)
	deadRouter(t).ServeHTTP(w, req)
	assert.Equal(t, http.StatusUnauthorized, w.Code, "with no cookie there is nothing to read")
}

// A player who closes the tab cancels the query too. That is not an error to
// look into, so it stays out of the error log.
func TestFailedRead_CancelledRequestLogsNoError(t *testing.T) {
	logs := func(ctx context.Context) string {
		var buf bytes.Buffer
		logger := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
		LoggerMiddleware(logger)(deadRouter(t)).ServeHTTP(
			httptest.NewRecorder(), signedInRequest(ctx, http.MethodGet, "/api/accounts/me", ""))
		return buf.String()
	}

	assert.Contains(t, logs(t.Context()), "level=ERROR", "a failed read is logged")

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	cancelled := logs(ctx)
	assert.NotContains(t, cancelled, "level=ERROR")
	assert.Contains(t, cancelled, "context canceled", "still there at debug")
}
