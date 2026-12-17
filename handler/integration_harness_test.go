//go:build integration

// Integration test harness.
//
// Tests in this file (and other *_integration_test.go files) talk to a real
// Postgres database. They are gated by the `integration` build tag so the
// default `go test ./...` run stays fast and hermetic.
//
// # Running
//
//	TEST_DATABASE_URL=postgres://uneasy:uneasy@localhost:5432/uneasy_test?sslmode=disable \
//	  go test -tags=integration ./handler/...
//
// If TEST_DATABASE_URL is unset, tests that use the harness are skipped.
// The database it points at is truncated between test cases; do not aim
// the harness at a production or dev database.
package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime/debug"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/gametest"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// mountedRouter is the deployed route table (Mount) over store and manager, with the
// session lookup in front of it, for an integration test to send requests to. Tests use this
// instead of building a chi router and mounting the handful of routes they drive: a route
// the deployment serves is then one the test can reach, and the other way round.
func mountedRouter(store *db.Store, manager *hub.Manager) *chi.Mux {
	r := chi.NewRouter()
	r.Use(countMountedRequests(manager))
	Mount(r, RouteConfig{Store: store, Manager: manager})
	return r
}

var (
	strayMu       sync.Mutex
	harnessStrays []string
	// mountedInFlight counts, for each manager, the requests a mounted router is serving.
	mountedInFlight sync.Map // *hub.Manager -> *atomic.Int32
)

// countMountedRequests makes the run fail (TestMain) on any message a mounted route sends with no
// request behind it. Such a message bypasses the outbox (ADR-010), so the page could draw it between
// the rest of a move's. Two kinds are counted:
//
//   - a send from a request that has already ended (a goroutine that outlives its route): always, since
//     no test makes one on purpose;
//   - a send on a context that is not a request's: only WHILE a mounted router is serving a request on
//     the manager. A test that calls a handler or an emitter directly, with no router in front, has no
//     request to send from.
func countMountedRequests(manager *hub.Manager) func(http.Handler) http.Handler {
	return countMountedRequestsInto(manager, func(site string) {
		strayMu.Lock()
		defer strayMu.Unlock()
		harnessStrays = append(harnessStrays, site+"\n"+string(debug.Stack()))
	})
}

// countMountedRequestsInto is countMountedRequests reporting each stray to record.
func countMountedRequestsInto(manager *hub.Manager, record func(site string)) func(http.Handler) http.Handler {
	v, _ := mountedInFlight.LoadOrStore(manager, new(atomic.Int32))
	inFlight := v.(*atomic.Int32)
	manager.SetStrayHandler(func(site string, requestEnded bool) {
		if !requestEnded {
			if inFlight.Load() == 0 {
				return
			}
		}
		record(site)
	})
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// A page's WebSocket lasts for the whole test and sends nothing of a move's.
			if strings.HasSuffix(r.URL.Path, "/ws") {
				next.ServeHTTP(w, r)
				return
			}
			inFlight.Add(1)
			defer inFlight.Add(-1)
			next.ServeHTTP(w, r)
		})
	}
}

// mountedDevRouter is mountedRouter with the /api/dev/* shortcuts mounted too, for a test that
// drives one (DevCreateAsset, DevTakeAsset...). Production mounts them only under UNEASY_DEV=1.
func mountedDevRouter(store *db.Store, manager *hub.Manager) *chi.Mux {
	r := chi.NewRouter()
	r.Use(countMountedRequests(manager))
	Mount(r, RouteConfig{Store: store, Manager: manager, DevRoutes: true})
	return r
}

// testDBURLEnv is the env var tests read to find the test Postgres. If
// unset, the harness skips.
const testDBURLEnv = "TEST_DATABASE_URL"

var (
	harnessOnce sync.Once
	harnessPool *pgxpool.Pool
	errHarness  error
)

// openTestDB returns a pool pointing at the test database, applying
// migrations exactly once per `go test` invocation. Skips the calling
// test if TEST_DATABASE_URL is unset. With it set, a database that can't be
// reached or migrated fails the test: a skip would let the package pass with
// nothing run, a broken migration included.
func openTestDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv(testDBURLEnv)
	if url == "" {
		t.Skipf("set %s to run integration tests", testDBURLEnv)
	}
	harnessOnce.Do(func() {
		cfg, err := pgxpool.ParseConfig(url)
		if err != nil {
			errHarness = fmt.Errorf("parse config: %w", err)
			return
		}
		// Set, not pgx's default of max(4, CPUs): 4 on CI's runner, more on a developer's Mac.
		// A test that holds a row and parks several requests behind it needs a connection for
		// each, for the lock and for the query that counts them, so at 4 it hung on CI alone.
		// Set here and not in the URL: the migrations read the URL and refuse pool_max_conns.
		cfg.MaxConns = 16
		// No JIT: it changes how long a query takes, never what it returns. truncateAll
		// DELETEs, so a table Postgres has not yet analysed keeps its emptied pages, and the
		// planner reads pages as rows: the notification tick's one-row query was priced past
		// jit_above_cost and compiled on every call, 400 ms instead of under 1 (one test took
		// 134 s). Production analyses its tables as they grow.
		cfg.ConnConfig.RuntimeParams["jit"] = "off"
		pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
		if err != nil {
			errHarness = fmt.Errorf("connect: %w", err)
			return
		}
		if err := pool.Ping(context.Background()); err != nil {
			errHarness = fmt.Errorf("ping: %w", err)
			return
		}
		if err := db.RunMigrations(url); err != nil {
			errHarness = fmt.Errorf("migrate: %w", err)
			return
		}
		harnessPool = pool
	})
	if errHarness != nil {
		t.Fatalf("test DB unavailable: %v", errHarness)
	}
	truncateAll(t, harnessPool)
	t.Cleanup(func() { assertNoStoredTags(t, harnessPool) })
	return harnessPool
}

// assertNoStoredTags fails a test that leaves a post holding assetMark's invisible tag
// (log_assets.go): whatever path wrote it, a player would read the id in the log. It runs on
// every test's posts, so a new path cannot skip it.
func assertNoStoredTags(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	rows, err := pool.Query(context.Background(),
		`SELECT body FROM scene_posts WHERE strpos(body, $1) > 0 OR strpos(system_data::text, $1) > 0`,
		assetRefFence)
	if err != nil {
		t.Errorf("tag check: %v", err)
		return
	}
	bodies, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Errorf("tag check: %v", err)
		return
	}
	for _, body := range bodies {
		t.Errorf("stored post holds an asset tag: %q", body)
	}
}

// truncateAll wipes every user table in the public schema between tests and
// puts every sequence back to 1, so the next test starts on an empty database.
// Enumerating information_schema avoids drift when migrations add, rename,
// or drop tables. schema_migrations is preserved so we don't re-run
// migrations each test.
//
// It DELETEs rather than TRUNCATEs. TRUNCATE ... CASCADE on our ~60 tables
// swaps in a fresh file for every table, index and TOAST relation and syncs
// them at commit: 130-270 ms a test on the dev container, against 3 ms for
// the DELETEs, and it was most of the handler package's six to nine minutes
// (1,200 tests, one reset each). Measurements: PR #344. Deleting a
// table's rows in an arbitrary order would trip the foreign keys, so the
// transaction runs with session_replication_role = replica, which skips FK
// enforcement (and every trigger) for the whole database being emptied
// anyway; setval(…, 1, false) is what RESTART IDENTITY did. The role must be a superuser to set that
// parameter, and the test fails with a message saying so if it is not.
//
// DELETE no longer gives the physical row order TRUNCATE did: a freshly
// truncated table hands rows back in insertion order, while a deleted row's
// space is reused, so a scan can come back in any order. Tests must not rely
// on it: give ties an explicit ORDER BY or row_order (createPlanOnRow), and
// move a unique flag in two statements, not one UPDATE that swaps it.
//
// DELETE does not take TRUNCATE's table-wide locks, so a goroutine left over
// from the previous test could still write during the reset. None does today.
func truncateAll(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	rows, err := pool.Query(ctx, `
		SELECT table_name
		FROM information_schema.tables
		WHERE table_schema = 'public'
		  AND table_type = 'BASE TABLE'
		  AND table_name <> 'schema_migrations'
	`)
	require.NoError(t, err)
	defer rows.Close()

	var tables []string
	for rows.Next() {
		var name string
		err := rows.Scan(&name)
		require.NoError(t, err)
		tables = append(tables, `"`+name+`"`)
	}
	require.NoError(t, rows.Err())
	if len(tables) == 0 {
		return
	}

	var sb strings.Builder
	sb.WriteString("BEGIN; SET LOCAL session_replication_role = replica;")
	for _, tbl := range tables {
		sb.WriteString("DELETE FROM " + tbl + ";")
	}
	sb.WriteString(`SELECT setval(c.oid, 1, false) FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relkind = 'S' AND n.nspname = 'public'; COMMIT;`)
	// Multiple statements: pgx sends them with the simple protocol when
	// there are no arguments.
	_, err = pool.Exec(ctx, sb.String())
	require.NoErrorf(t, err, "resetting the test database: the integration database needs a "+
		"superuser role (session_replication_role is superuser-only); the dev and CI roles are")
}

// testGame is the return shape of newTestGame. All IDs are fresh — callers
// may index players[i] freely; they are stored in seat_order 1..N with
// power ranks also 1..N (player[0] = highest-ranked).
type testGame struct {
	Game    dbgen.Game
	Players []dbgen.Player
}

// newTestGame is a thin wrapper around gametest.SeedMainEvent that
// generates fresh usernames per call. The implementation lives in the
// shared gametest package so the dev /api/dev/seed endpoint and these
// tests stay aligned. Optional gametest.Option values (WithCurrentRow,
// WithRankings, WithPlan) shape the board beyond the blank row-1 default.
func newTestGame(t *testing.T, q *dbgen.Queries, n int, opts ...gametest.Option) testGame {
	t.Helper()
	require.GreaterOrEqual(t, n, 2)
	require.LessOrEqual(t, n, 5)
	usernames := make([]string, n)
	for i := range usernames {
		usernames[i] = fmt.Sprintf("p%d-%s", i+1, randSuffix())
	}
	seeded, err := gametest.SeedMainEvent(context.Background(), q, usernames, opts...)
	require.NoError(t, err)
	return testGame{Game: seeded.Game, Players: seeded.Players}
}

// destroyPlayerAssets destroys every asset a player owns. Seeded games now give
// each player a main-character peer (mirroring the prologue), so tests that need
// a player with genuinely no assets/peers must clear the seed first.
func destroyPlayerAssets(t *testing.T, q *dbgen.Queries, playerID int64) {
	t.Helper()
	ctx := context.Background()
	assets, err := q.ListAssetsByOwner(ctx, playerID)
	require.NoError(t, err)
	for i := range assets {
		require.NoError(t, q.DestroyAsset(ctx, assets[i].ID))
	}
}

// serveAs runs h on req as accountID, the way a browser holding that account's
// session cookie would reach it: a real sessions row, the cookie EnsureSession
// reads, and EnsureSession itself, so the handler sees the account exactly as
// it does in production. Returns the recorded response.
func serveAs(
	t *testing.T,
	q *dbgen.Queries,
	accountID int64,
	h http.HandlerFunc,
	req *http.Request,
) *httptest.ResponseRecorder {
	t.Helper()
	tok, err := db.NewCookieToken()
	require.NoError(t, err)
	_, err = q.CreateSession(t.Context(), dbgen.CreateSessionParams{Token: tok, AccountID: accountID})
	require.NoError(t, err)
	req.AddCookie(&http.Cookie{Name: appMiddleware.SessionCookie, Value: tok})
	w := httptest.NewRecorder()
	appMiddleware.EnsureSession(q)(h).ServeHTTP(w, req)
	return w
}

// randSuffix returns a short random string for distinct join codes /
// cookie tokens across subtests within the same process lifetime.
func randSuffix() string {
	s, err := db.NewCookieToken()
	if err != nil {
		return "xxxxx"
	}
	if len(s) > 8 {
		return s[:8]
	}
	return s
}

// createPlanOnRow inserts a plan row directly with sensible defaults. Used
// by tests that need a target plan to demand against without driving the
// full preparation flow for an unrelated plan type.
func createPlanOnRow(
	t *testing.T,
	q *dbgen.Queries,
	game *dbgen.Game,
	preparer *dbgen.Player,
	planType model.PlanType,
	category model.RankingCategory,
	row int16,
) dbgen.Plan {
	t.Helper()
	// Each plan goes after the ones already on the row, as preparing one does,
	// so a row never holds two plans with the same row_order. A tie is sorted
	// by whichever row the table happens to return first, which follows where
	// Postgres put it: insertion order on a freshly truncated table, but not
	// once a deleted row's space is reused (see truncateAll).
	onRow, err := q.ListPlansByRow(context.Background(), dbgen.ListPlansByRowParams{GameID: game.ID, RowNumber: &row})
	require.NoError(t, err)
	p, err := q.CreatePlan(context.Background(), dbgen.CreatePlanParams{
		GameID:        game.ID,
		PlanType:      planType,
		Category:      category,
		PreparerID:    preparer.ID,
		RowNumber:     &row,
		RowOrder:      int16(len(onRow)),
		PreparedAtRow: game.CurrentRow,
	})
	require.NoError(t, err)
	return p
}

// insertCardOK inserts a player_cards row and fails the test on error.
// InsertPlayerCard returns the row (the claim path hands rows to clients),
// which tests seeding hands don't need.
func insertCardOK(t *testing.T, ctx context.Context, q *dbgen.Queries, params dbgen.InsertPlayerCardParams) {
	t.Helper()
	_, err := q.InsertPlayerCard(ctx, params)
	require.NoError(t, err)
}
