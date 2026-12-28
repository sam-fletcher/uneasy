//go:build integration

package handler

// "No such row" and "the read failed" side by side, on the routes that read one
// row and answer a refusal when it isn't there. The store's reads go to the real
// database except the one named query, which fails.

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/gametest"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
)

// failingQuery is the pool with one sqlc query broken, and remembers that it
// failed it. It breaks every run of the query, or with nth set the nth run alone.
// A transaction begun from it is the pool's own, so only reads outside one fail.
type failingQuery struct {
	pool      *pgxpool.Pool
	name      string
	nth, runs int
	ran       bool
}

var errReadFailed = errors.New("failingQuery: the database did not answer")

func (f *failingQuery) breaks(sql string) bool {
	if !strings.Contains(sql, "-- name: "+f.name+" ") {
		return false
	}
	f.runs++
	if f.nth != 0 && f.runs != f.nth {
		return false
	}
	f.ran = true
	return true
}

func (f *failingQuery) Begin(ctx context.Context) (pgx.Tx, error) { return f.pool.Begin(ctx) }

func (f *failingQuery) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	if f.breaks(sql) {
		return pgconn.CommandTag{}, errReadFailed
	}
	return f.pool.Exec(ctx, sql, args...)
}

func (f *failingQuery) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	if f.breaks(sql) {
		return nil, errReadFailed
	}
	return f.pool.Query(ctx, sql, args...)
}

func (f *failingQuery) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	if f.breaks(sql) {
		return failedRow{}
	}
	return f.pool.QueryRow(ctx, sql, args...)
}

func (f *failingQuery) SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults {
	err := stoppedBatch(b, func(sql string) error {
		if f.breaks(sql) {
			return errReadFailed
		}
		return nil
	})
	if err != nil {
		return pgx.FailedBatchResults(b, err)
	}
	return f.pool.SendBatch(ctx, b)
}

type failedRow struct{}

func (failedRow) Scan(...any) error { return errReadFailed }

func TestFailedReadAnswers500NotAsThoughNothingWasThere(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	ctx := context.Background()

	g := newTestGame(t, q, 2)
	outsiders, err := gametest.SeedMainEvent(ctx, q, []string{"o1-" + randSuffix(), "o2-" + randSuffix()})
	require.NoError(t, err)
	session := func(accountID int64) string {
		tok, err := db.NewCookieToken()
		require.NoError(t, err)
		_, err = q.CreateSession(ctx, dbgen.CreateSessionParams{Token: tok, AccountID: accountID})
		require.NoError(t, err)
		return tok
	}
	member := session(g.Players[0].AccountID)
	outsider := session(outsiders.Players[0].AccountID)
	table := fmt.Sprintf("/api/tables/%d", g.Game.ID)

	cases := []struct {
		name  string
		query string // the read that fails
		// the request, and who sends it when nothing is broken
		method, path, body, token string
		working                   int // the answer when the read works: nothing there, or the table
	}{
		{"session", "GetSessionWithAccount", "GET", "/api/accounts/me", "", "no-such-session", 401},
		{"log in", "GetAccountByUsername", "POST", "/api/sessions", `{"username":"nobody","password":"x"}`, "", 401},
		{"table with its game", "GetPlayerAndGameByAccount", "GET", table + "/state", "", outsider, 403},
		{
			"seat at the table",
			"GetPlayerByAccountAndGame",
			"GET",
			table + "/posts/anchor?code=row.advanced&row=13",
			"",
			outsider,
			403,
		},
		{"live connection", "GetPlayerByAccountAndGame", "GET", table + "/ws", "", outsider, 403},
		{
			"jump by row",
			"FindAnchorPostByRow",
			"GET",
			table + "/posts/anchor?code=row.advanced&row=13",
			"",
			member,
			404,
		},
		{
			"jump by plan",
			"FindAnchorPostByPlan",
			"GET",
			table + "/posts/anchor?code=plan.prepared&plan_id=999999",
			"",
			member,
			404,
		},
		{
			"jump to a plan with no line",
			"GetPlanByID",
			"GET",
			table + "/posts/anchor?code=plan.resolving&plan_id=999999",
			"",
			member,
			404,
		},
		{
			"jump by scene",
			"FindAnchorPostByScene",
			"GET",
			table + "/posts/anchor?code=scene.started&scene_id=999999",
			"",
			member,
			404,
		},
		{"join code", "GetGameByJoinCode", "POST", "/api/tables/join", `{"join_code":"NOSUCH"}`, member, 404},
		{"table", "GetGameByID", "GET", table, "", member, 200},
		{"asset", "GetAssetByID", "POST", "/api/assets/999999/marginalia", `{}`, member, 404},
		{"plan", "GetPlanByID", "GET", "/api/plans/999999", "", member, 404},
		{"roll", "GetDiceRollByID", "GET", "/api/rolls/999999", "", member, 404},
		{"reveal", "GetSimultaneousReveal", "GET", "/api/reveals/999999", "", member, 404},
		{"law", "GetLawByID", "PATCH", "/api/laws/999999", `{}`, member, 404},
		{"rumor", "GetRumorByID", "PATCH", "/api/rumors/999999", `{}`, member, 404},
		{"message to edit", "GetScenePostByID", "PATCH", table + "/posts/999999", `{"body":"x"}`, member, 404},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			send := func(dbtx dbgen.DBTX, token string) *httptest.ResponseRecorder {
				req := httptest.NewRequestWithContext(t.Context(), c.method, c.path, strings.NewReader(c.body))
				if token != "" {
					req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: token})
				}
				w := httptest.NewRecorder()
				mountedRouter(&db.Store{Pool: pool, Q: dbgen.New(dbtx)}, hub.NewManager()).ServeHTTP(w, req)
				return w
			}

			w := send(pool, c.token)
			assert.Equalf(t, c.working, w.Code, "read works: %s", w.Body)

			// As the member, so the reads before the broken one all succeed.
			token := c.token
			if token == outsider {
				token = member
			}
			broken := &failingQuery{pool: pool, name: c.query}
			w = send(broken, token)
			require.Truef(t, broken.ran, "%s never ran, so this case tests nothing: %s", c.query, w.Body)
			assert.Equalf(t, http.StatusInternalServerError, w.Code, "read failed: %s", w.Body)
			assert.JSONEq(t, failedReadBody, w.Body.String())
		})
	}
}
