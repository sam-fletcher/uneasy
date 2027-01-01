// Command server is the Uneasy API and WebSocket server.
//
// Configuration is via environment variables:
//
//	DATABASE_URL   Postgres connection string (required)
//	PORT           HTTP listen port (default: 8080)
//	DEV_MODE       If "true", proxy non-API requests to VITE_URL
//	VITE_URL       Vite dev server address (default: http://localhost:5173)
//	PUBLIC_ORIGIN  Public URL the server is reachable at, e.g.
//	               "https://uneasy.example". Unset = today's dev behavior
//	               (cookies without Secure, no HSTS, WebSocket accepts any
//	               Origin). When set with an "https://" scheme: session
//	               cookies get the Secure flag, responses get HSTS, and the
//	               WebSocket handshake only accepts the given host as Origin.
//	DISCORD_WEBHOOK_URL  Discord webhook for feedback/reset-request
//	               notifications (adr/FEEDBACK_AND_RESET_PLAN.md). Unset in
//	               dev: notifications are logged to stdout instead of posted.
//	VAPID_PUBLIC_KEY
//	VAPID_PRIVATE_KEY
//	VAPID_SUBJECT  Web-push signing keypair and contact subject
//	               (adr/NOTIFICATIONS_PLAN.md). Unset in dev: turn
//	               notifications are logged to stdout instead of sent.
package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/httprate"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"uneasy/db"
	"uneasy/handler"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/ops"
)

// compressLevel is the gzip level for API JSON and static assets. 5 is the
// usual server default: within a couple of percent of gzip -9 on text at a
// fraction of the CPU, which matters on a shared-CPU host.
const compressLevel = 5

// Cache-Control values for the embedded frontend. SvelteKit content-hashes
// everything under /_app/immutable/, so those URLs can never change meaning
// and are safe to pin for a year. Fonts are *not* hashed (they ship from
// static/), so they get a month — long enough to stop the re-download, short
// enough that swapping a typeface isn't a year-long cache poisoning.
// Everything else revalidates: index.html because a stale one points at
// asset hashes that no longer exist after a redeploy, and service-worker.js
// because a cached service worker is close to unrecoverable in the field.
const (
	cacheImmutable  = "public, max-age=31536000, immutable"
	cacheFonts      = "public, max-age=2592000"
	cacheRevalidate = "no-cache"
)

const (
	timeOutRead     = 15 * time.Second
	timeOutReqest   = 30 * time.Second
	timeOutWrite    = 0 // 0 = no write timeout (needed for WebSocket and SSE)
	timeOutIdle     = 60 * time.Second
	timeOutShutdown = 10 * time.Second
	// timeOutMovedWaits bounds the writes made after the drain. The two
	// together stay under the platform's draining seconds (DECISIONS, hosting).
	timeOutMovedWaits = 3 * time.Second
)

// poolMaxConnIdleTime closes pool connections that sit unused, rather than
// pgx's 30-minute default. Opening a connection and preparing statements on it
// again makes a move a few hundred ms slower, so it is long enough that a move
// a few minutes after the last request finds its connections open. Not 5
// minutes or more: a serverless Postgres (e.g. Neon) suspends after 5 minutes
// without a query and severs open connections when it does. The pool checks
// once a minute, so a connection closes 4 to 5 minutes after its last use, and
// reopens on demand.
//
// pgx also pings a connection idle for over a second before handing it out, a
// round trip. We keep that on purpose: it hides a connection the database has
// closed, as when Neon restarts for maintenance (DECISIONS, hosting).
const poolMaxConnIdleTime = 4 * time.Minute

// credentialRateLimit and credentialRateWindow bound POST /api/sessions
// (login), POST /api/accounts (signup), the password-reset routes and the
// three passkey begins, sharing one bucket per IP
// (TestCredentialRoutesAreRateLimited lists them).
// Generous enough that no honest player ever sees it; it exists to end
// offline-speed bcrypt guessing and drive-by account spam.
const (
	credentialRateLimit  = 10
	credentialRateWindow = time.Minute
)

func main() {
	devMode := env("DEV_MODE", "false") == "true"
	// Debug logging (the per-request "db trace" lines, see
	// middleware/querytrace.go) is a dev-only affordance: the dev containers
	// set DEV_MODE, and UNEASY_DEV=1 alone (a prod-like binary with the dev
	// routes) gets it too. Production stays at Info.
	logLevel := slog.LevelInfo
	if devMode || devRoutesEnabled() {
		logLevel = slog.LevelDebug
	}
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: logLevel,
	}))
	slog.SetDefault(logger)

	dbURL := mustEnv("DATABASE_URL", logger)
	port := env("PORT", "8080")
	viteURL := env("VITE_URL", "http://localhost:5173")
	publicOrigin := env("PUBLIC_ORIGIN", "")
	secureMode := strings.HasPrefix(publicOrigin, "https://")
	publicHost := parsePublicHost(publicOrigin)
	// Passkeys are bound to this origin's host (handler/passkeys.go). A bad
	// PUBLIC_ORIGIN stops the server here rather than at the first passkey.
	if err := handler.SetWebAuthnOrigin(publicOrigin); err != nil {
		logger.Error("PUBLIC_ORIGIN can't be used for passkeys", "error", err)
		os.Exit(1)
	}
	if publicOrigin == "" && !devMode && !devRoutesEnabled() {
		// Unset, passkeys accept only pages served from localhost: a
		// production server would refuse every passkey, quietly.
		logger.Warn("PUBLIC_ORIGIN is unset: passkeys work only from localhost")
	}
	discordWebhookURL := env("DISCORD_WEBHOOK_URL", "")
	vapidPublicKey := env("VAPID_PUBLIC_KEY", "")
	vapidPrivateKey := env("VAPID_PRIVATE_KEY", "")
	vapidSubject := env("VAPID_SUBJECT", "")

	// ── Server ────────────────────────────────────────────────────────────────

	if err := runServer(logger, dbURL, port, devMode, viteURL, secureMode, publicHost,
		discordWebhookURL, vapidPublicKey, vapidPrivateKey, vapidSubject); err != nil {
		logger.Error("server failed", "error", err)
		os.Exit(1)
	}
}

// devRoutesEnabled reports whether UNEASY_DEV=1, the switch that mounts
// /api/dev/*, /debug/pprof/* and the per-request db trace. Read from the
// environment each time; it is a handful of startup calls.
func devRoutesEnabled() bool {
	return os.Getenv("UNEASY_DEV") == "1"
}

// parsePublicHost extracts the host (e.g. "uneasy.example") from a
// PUBLIC_ORIGIN value like "https://uneasy.example". Returns "" if origin is
// unset or unparseable, in which case callers fall back to dev behavior.
func parsePublicHost(origin string) string {
	if origin == "" {
		return ""
	}
	u, err := url.Parse(origin)
	if err != nil {
		return ""
	}
	return u.Host
}

// runServer starts the server and handles all initialization.
func runServer(
	logger *slog.Logger,
	dbURL, port string,
	devMode bool,
	viteURL string,
	secureMode bool,
	publicHost string,
	discordWebhookURL string,
	vapidPublicKey, vapidPrivateKey, vapidSubject string,
) error {
	poolCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		return fmt.Errorf("parse database url: %w", err)
	}
	poolCfg.MaxConnIdleTime = poolMaxConnIdleTime
	// Database-failure alert (docs/OPERATIONS.md "Alerts"): a tracer on the pool
	// sees every query and every connection attempt, so there is one place to
	// notice the database failing and nothing extra is ever asked of it. In dev
	// it also forwards to the per-request statement counter for the "db trace"
	// log lines (dev only: production has no counter).
	dbTracer := ops.DBTracer{Monitor: ops.NewDBMonitor(time.Now, handler.PostOpsAlert)}
	dbTracer.Inner = dbQueryTracer(devMode || devRoutesEnabled(), os.Getenv(tripDelayEnv))
	poolCfg.ConnConfig.Tracer = dbTracer
	dbPool, err := pgxpool.NewWithConfig(context.Background(), poolCfg)
	if err != nil {
		return fmt.Errorf("connect to database: %w", err)
	}
	defer dbPool.Close()

	// Verify the connection is live.
	if err = dbPool.Ping(context.Background()); err != nil {
		return fmt.Errorf("ping database: %w", err)
	}
	logger.Info("connected to database")

	if err = db.RunMigrations(dbURL); err != nil {
		return fmt.Errorf("run migrations: %w", err)
	}
	logger.Info("migrations applied")

	store := db.NewStore(dbPool)

	if err := store.Q.DeleteExpiredSessions(context.Background()); err != nil {
		logger.Warn("startup expired-session cleanup failed", "error", err)
	} else {
		logger.Info("expired sessions cleaned up")
	}
	go expireSessionsDaily(logger, store)

	manager := hub.NewManager()
	manager.SetLogger(logger)
	go notifyTicker(logger, store, manager, newBackupWatch(logger, store))

	// A game parked mid-ranking across a deploy may sit on a track nobody can act on now.
	for _, serr := range handler.SettleParkedRankings(context.Background(), store, manager) {
		logger.Warn("startup ranking settle failed", "error", serr)
	}

	router := setupRouter(logger, store, manager, devMode, secureMode, publicHost,
		discordWebhookURL, vapidPublicKey, vapidPrivateKey, vapidSubject)

	warmer := newDBWarmer(logger, dbPool.Ping)
	if err := setupFrontend(router, devMode, viteURL, func() { warmer.Warm() }); err != nil {
		return err
	}

	// Start server

	addr := fmt.Sprintf(":%s", port)
	logger.Info("server starting", "addr", addr, "dev_mode", devMode)

	srv := &http.Server{
		Addr:         addr,
		Handler:      router,
		ReadTimeout:  timeOutRead,
		WriteTimeout: timeOutWrite,
		IdleTimeout:  timeOutIdle,
	}

	// Serve until the platform asks us to stop (SIGTERM on deploys and
	// machine stops; SIGINT for ctrl-C locally), then drain in-flight
	// requests. Shutdown doesn't wait for hijacked connections, so open
	// WebSockets don't block it — they die with the process, and clients
	// auto-reconnect (see frontend/src/lib/sync/ws.ts).
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		return fmt.Errorf("server error: %w", err)
	case <-ctx.Done():
	}

	return shutDown(logger, srv, store, manager)
}

// shutDown drains the running requests, then does what would otherwise be lost
// with the process.
func shutDown(logger *slog.Logger, srv *http.Server, store *db.Store, manager *hub.Manager) error {
	logger.Info("shutdown signal received, draining requests")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), timeOutShutdown)
	defer cancel()
	drainErr := srv.Shutdown(shutdownCtx)
	if drainErr == nil {
		// A push sent after its request was answered may still be out, and would
		// be lost with the process: wait for them, on the same deadline.
		handler.WaitForPushes(shutdownCtx)
	}
	// The memory of who has moved, and who has used their table, dies with the
	// process, so the waits those moves ended are cleared now, and the ping holds
	// those uses ended. Each writes only if there is something; a failure is
	// logged.
	movedCtx, movedCancel := context.WithTimeout(context.Background(), timeOutMovedWaits)
	defer movedCancel()
	handler.ClearMovedWaits(movedCtx, store.Q, logger, manager.Moves(), time.Now())
	handler.EndUsedPingHolds(movedCtx, store.Q, logger, manager.Uses())
	if drainErr != nil {
		return fmt.Errorf("graceful shutdown: %w", drainErr)
	}
	logger.Info("server stopped")
	return nil
}

// setupRouter creates and configures the HTTP router: the outer middleware, then the
// API routes, which handler.Mount registers.
func setupRouter(
	logger *slog.Logger,
	store *db.Store,
	manager *hub.Manager,
	devMode, secureMode bool,
	publicHost string,
	discordWebhookURL string,
	vapidPublicKey, vapidPrivateKey, vapidSubject string,
) *chi.Mux {
	r := chi.NewRouter()

	// Configure cookie/WebSocket-origin behavior once, before any routes are
	// mounted — mirrors how UNEASY_DEV is read once at startup below.
	handler.SetSecureCookies(secureMode)
	handler.SetDiscordWebhookURL(discordWebhookURL)
	handler.SetFeedbackLogBodies(devRoutesEnabled())
	handler.SetVAPIDKeys(vapidPublicKey, vapidPrivateKey, vapidSubject)
	wsOriginPatterns := []string{"*"}
	if publicHost != "" {
		wsOriginPatterns = []string{publicHost}
	}

	// Standard middleware: structured request logging and panic recovery.
	// The request timeout is applied per-scope below — WebSocket connections
	// are long-lived and must not run under it (their request context would
	// be cancelled mid-session, killing the connection).
	r.Use(chimiddleware.RequestID)
	r.Use(clientIPResolver(secureMode))
	r.Use(chimiddleware.Logger)
	r.Use(chimiddleware.Recoverer)
	r.Use(handler.LoggerMiddleware(logger))
	r.Use(appMiddleware.SecurityHeaders(appMiddleware.HeadersConfig{DevMode: devMode, SecureMode: secureMode}))

	// Shared by the credential endpoints below: one bucket per client IP
	// across signup, login, both password-reset routes and the passkey begins. The IP is the one
	// clientIPResolver established above — see credentialIPKey.
	credentialLimiter := httprate.LimitBy(credentialRateLimit, credentialRateWindow,
		credentialIPKey,
		httprate.WithLimitHandler(tooManyAttempts),
		httprate.WithErrorHandler(clientIPUnavailable(logger)))

	// Liveness probe for the hosting platform. Deliberately DB-free: a
	// health check that queried Postgres would count as activity and keep a
	// scale-to-zero database (e.g. Neon) awake around the clock.
	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})

	// Profiling endpoints (/debug/pprof/*) — dev-gated like /api/dev/*,
	// never mounted in production.
	if devRoutesEnabled() {
		r.Mount("/debug", chimiddleware.Profiler())
	}

	// The dev-only routes and their log lines. Whether they are mounted is decided
	// here, once, and Mount is told.
	devRoutes := devRoutesEnabled()
	if devRoutes {
		logger.Warn("dev routes are MOUNTED — never run this in production")
	} else {
		logger.Info("dev routes are OFF")
	}
	cfg := handler.RouteConfig{
		Store:            store,
		Manager:          manager,
		WSOriginPatterns: wsOriginPatterns,
		DevRoutes:        devRoutes,
		CredentialLimit:  credentialLimiter,
		RequestTimeout:   timeOutReqest,
		CompressLevel:    compressLevel,
	}
	if devMode || devRoutes {
		cfg.QueryTrace = appMiddleware.QueryTraceLog(logger)
	}

	// API routes — the table lives in handler.Mount so the tests mount the same one.
	handler.Mount(r, cfg)
	return r
}

//go:embed all:frontend_dist
var frontendFS embed.FS

// setupFrontend configures frontend routing (Vite proxy in dev, static in prod).
//
// warm, if non-nil, is called (without blocking) whenever index.html is served
// to a request carrying the session cookie — see dbWarmer for why that exact
// gate. Dev mode proxies everything to Vite and never calls it; locally the
// database is sub-millisecond away, so there is nothing to hide.
func setupFrontend(r *chi.Mux, devMode bool, viteURL string, warm func()) error {
	if devMode {
		target, err := url.Parse(viteURL)
		if err != nil {
			return fmt.Errorf("parse vite url: %w", err)
		}
		proxy := httputil.NewSingleHostReverseProxy(target)
		r.Handle("/*", proxy)
		return nil
	}

	sub, err := fs.Sub(frontendFS, "frontend_dist")
	if err != nil {
		return fmt.Errorf("sub frontend_dist: %w", err)
	}
	// Go's stdlib mime type table has no .webmanifest entry (unlike Vite's
	// dev server, which sets this correctly) — without it, http.FileServer
	// falls back to content-sniffing and serves the PWA manifest
	// (adr/NOTIFICATIONS_PLAN.md Session 4) as text/plain instead of
	// application/manifest+json.
	if err := mime.AddExtensionType(".webmanifest", "application/manifest+json"); err != nil {
		return fmt.Errorf("register .webmanifest mime type: %w", err)
	}
	fileServer := http.FileServer(http.FS(sub))
	const indexHTML = "index.html"
	// gzip the JS/CSS/HTML on the way out. Without this the table page ships
	// ~626KB of uncompressed JS+CSS; gzipped it's ~170KB. Vite's dev server
	// does its own compression, which is why this only ever bit in production.
	compress := chimiddleware.Compress(compressLevel)
	static := compress(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		// Team-only pages under /dev/ stay out of search results. Set from the
		// request path before the SPA fallback below rewrites it, so every
		// /dev/ path gets the header, including ones that serve index.html.
		// Crawlers read the header without running the page's own meta tag.
		if strings.HasPrefix(req.URL.Path, "/dev/") {
			w.Header().Set("X-Robots-Tag", "noindex")
		}
		// SPA fallback: if the requested path doesn't exist in the embed,
		// serve index.html so client-side routing can take over.
		path := strings.TrimPrefix(req.URL.Path, "/")
		if path == "" {
			path = indexHTML
		}
		served := path
		if _, err := fs.Stat(sub, path); err != nil {
			req = req.Clone(req.Context())
			req.URL.Path = "/"
			served = indexHTML
		}
		// Keyed off what we're actually serving, not what was asked for. A
		// request for a hashed asset that isn't in this build falls through to
		// index.html above, and marking *that* immutable would pin a stale
		// index in the browser for a year — the redeploy failure mode in
		// docs, but permanent.
		w.Header().Set("Cache-Control", cacheControlFor(served))
		// Wake the database while the browser is still fetching the bundle.
		// Only for the page itself (the asset requests that follow it ride
		// behind this one) and only for a signed-in visitor: anonymous hits
		// on "/" are mostly crawlers, and waking a scale-to-zero database for
		// them is the CU-budget failure notifyTickInterval documents.
		if warm != nil && served == indexHTML {
			if _, err := req.Cookie(appMiddleware.SessionCookie); err == nil {
				warm()
			}
		}
		fileServer.ServeHTTP(w, req)
	}))
	r.Handle("/*", static)
	return nil
}

// cacheControlFor returns the Cache-Control value for an embed-relative path.
//
// This exists because http.FileServer over an embed.FS emits no cache
// validators at all: embedded files report a zero ModTime, so ServeContent
// skips Last-Modified, and there's no ETag either. With nothing to revalidate
// against, every browser re-downloaded the whole bundle on every single load.
func cacheControlFor(path string) string {
	switch {
	case strings.HasPrefix(path, "_app/immutable/"):
		return cacheImmutable
	case strings.HasPrefix(path, "fonts/"):
		return cacheFonts
	default:
		return cacheRevalidate
	}
}

// clientIPResolver returns the middleware that establishes this deployment's
// trusted client IP, readable anywhere downstream via chimiddleware.GetClientIP.
//
// It replaces chimiddleware.RealIP, which is spoofable (GHSA-3fxj-6jh8-hvhx,
// GHSA-rjr7-jggh-pgcp, GHSA-9g5q-2w5x-hmxf): RealIP overwrites r.RemoteAddr
// from the LEFTMOST X-Forwarded-For entry, or from True-Client-IP / X-Real-IP
// whether or not the platform sets them — all of which the client controls
// end to end. On a credential rate limiter that cuts both ways: rotate the
// header for a fresh bucket per request and the limit is gone, or pin it to a
// victim's IP and they are locked out of their own account.
//
// behindProxy is secureMode. TLS terminates at Railway's edge, so an https://
// PUBLIC_ORIGIN means a proxy sits in front of us, while the plain-http origin
// that local dev and docker compose use means nothing does.
func clientIPResolver(behindProxy bool) func(http.Handler) http.Handler {
	if !behindProxy {
		// Direct connection: the TCP peer is the client, and no forwarding
		// header should be believed. This is what KeyByIP used to do.
		return chimiddleware.ClientIPFromRemoteAddr
	}
	// Behind Railway's edge. The 1 is a deliberate "rightmost entry only":
	// take the LAST X-Forwarded-For entry, appended by the hop nearest us,
	// past anything a client can write, and set no IP at all if it fails to
	// parse. That is what the no-argument ClientIPFromXFF() did before chi
	// 5.4.0 made it panic at startup, so behaviour is unchanged.
	//
	// The other variants don't fit. ClientIPFromXFF with explicit CIDRs would
	// be better, but Railway publishes no IP list for its anycast edge. A
	// larger ClientIPFromXFFTrustedProxies count needs a stable hop count, and
	// it is not stable: a live response carries
	// `x-hikari-trace: ord1.zmv5,den1.my59` (two POPs), and it shifts again if
	// Railway's CDN is ever switched on.
	//
	// So 1 fails safe when a hop is added. The entry we read is still one a
	// proxy wrote, never the client, so nobody can forge their way into
	// another bucket. The limiter just sees that proxy's IP and clients share
	// buckets: too strict, never too lax. A count above the real hop count
	// would instead read client-written entries, which is the spoofing hole.
	return chimiddleware.ClientIPFromXFFTrustedProxies(1)
}

// errNoClientIP means no trusted client IP could be resolved for a request.
var errNoClientIP = errors.New("no trusted client IP")

// credentialIPKey is the credential limiter's bucket key: the trusted client
// IP, with IPv6 clients bucketed by /64 so one client cannot walk its own
// address space for a fresh bucket per request.
//
// The unresolved case has to error rather than fall through. CanonicalizeIP
// maps "" to "", and "" is a perfectly valid bucket key — every request in the
// process would share ONE bucket and every login site-wide would stop after
// credentialRateLimit per window. Erroring keeps such a misconfiguration loud
// and confined to these four routes.
func credentialIPKey(r *http.Request) (string, error) {
	ip := chimiddleware.GetClientIP(r.Context())
	if ip == "" {
		return "", errNoClientIP
	}
	return httprate.CanonicalizeIP(ip), nil
}

// clientIPUnavailable is the httprate error handler for the credential
// endpoints, reached when credentialIPKey cannot resolve a client IP. It
// replaces httprate's default, which echoes the raw error as plain text under
// 428 Precondition Required. 503 is the honest code: the fault is ours, not
// the caller's, and it is worth retrying once we are configured correctly.
func clientIPUnavailable(logger *slog.Logger) func(http.ResponseWriter, *http.Request, error) {
	return func(w http.ResponseWriter, r *http.Request, err error) {
		logger.ErrorContext(r.Context(), "credential request rejected: no trusted client IP",
			"error", err, "path", r.URL.Path, "remote_addr", r.RemoteAddr)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error": "could not verify your connection — try again shortly",
		})
	}
}

// tooManyAttempts is the httprate limit-exceeded handler for the credential
// endpoints, shaped like handler package's {"error": "..."} responses.
func tooManyAttempts(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusTooManyRequests)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error": "too many attempts — wait a minute",
	})
}

// sessionCleanupInterval is how often expireSessionsDaily sweeps expired
// sessions after the one-off startup cleanup in runServer.
const sessionCleanupInterval = 24 * time.Hour

// expireSessionsDaily deletes year-stale sessions once a day for the life of
// the process. EnsureSession bumps last_seen at most hourly (see
// middleware.sessionTouchInterval), so an active player's session is never
// touched by this — only sessions abandoned for a full year are removed.
func expireSessionsDaily(logger *slog.Logger, store *db.Store) {
	ticker := time.NewTicker(sessionCleanupInterval)
	defer ticker.Stop()
	for range ticker.C {
		if err := store.Q.DeleteExpiredSessions(context.Background()); err != nil {
			logger.Warn("expired session cleanup failed", "error", err)
		}
	}
}

// notifyTicker runs RunNotificationTick at :15 and :45 by the clock
// (handler.NextNotificationSlot) for the life of the process, the same
// reconcile+send pass every tick — no separate hooks in mutation handlers to
// keep in sync (see the plan's rationale). The tick is told the slot it was
// scheduled for, which every reminder time is computed from.
//
// Half an hour apart is a budget, not a preference. This was time.Minute until
// the 2026-07-12 post-deploy finding (adr/PUBLIC_LAUNCH_PLAN.md "Post-deploy
// finding"): a query every 60s never lets Neon's 5-minute idle timer fire, so
// the free-tier compute never suspends — ~730 h/mo × 0.25 CU ≈ 182 CU-hr,
// blowing the 100 CU-hr/mo free cap around day 16–17. At 30 minutes the compute
// wakes for the query, holds ~5 min for the idle timer, then suspends for the
// rest of the interval — roughly 10 min awake per hour ≈ 30 CU-hr/mo,
// comfortably inside the cap with headroom for real player traffic on top.
//
// The cost is that a waitee's ladder starts at the first tick after they block,
// so the first reminder comes up to half an hour after its hour.
//
// The daily backup-overdue check rides on the same tick (ops.BackupWatch): the
// tick already wakes the database, so the check adds no wake-up of its own.
//
// A tick is stamped with the slot it slept to, unless the process was frozen
// past it: then with the current one, so a 22:45 slot can't send at 23:30.
func notifyTicker(logger *slog.Logger, store *db.Store, used handler.TableUse, backups *ops.BackupWatch) {
	var last time.Time
	for {
		slot := handler.NextNotificationSlot(time.Now())
		if !slot.After(last) {
			// The sleep ended a hair early by the wall clock: don't run a slot twice.
			slot = handler.NextNotificationSlot(last)
		}
		time.Sleep(time.Until(slot))
		slot = handler.NearestNotificationSlot(time.Now())
		last = slot
		handler.RunNotificationTick(context.Background(), store, logger, used, slot)
		backups.Tick(context.Background())
	}
}

// newBackupWatch wires the backup-overdue check to the database and Discord.
func newBackupWatch(logger *slog.Logger, store *db.Store) *ops.BackupWatch {
	return &ops.BackupWatch{
		Fetch: func(ctx context.Context) (time.Time, bool, error) {
			ts, err := store.Q.GetBackupLastSuccess(ctx)
			if errors.Is(err, pgx.ErrNoRows) {
				return time.Time{}, false, nil
			}
			if err != nil {
				return time.Time{}, false, err
			}
			return ts.Time, true, nil
		},
		Now:  time.Now,
		Post: handler.PostOpsAlert,
		Log:  logger,
	}
}

// env returns the value of key, or fallback if unset/empty.
func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// mustEnv returns the value of key, or exits if it's unset/empty.
func mustEnv(key string, logger *slog.Logger) string {
	v := os.Getenv(key)
	if v == "" {
		logger.Error("required environment variable not set", "key", key)
		os.Exit(1)
	}
	return v
}

// tripDelayEnv is the dev-only environment variable that makes every database statement wait
// that long (a Go duration, "25ms"), so a laptop's database is as slow as production's and the
// races that need time can show (docs/development/dev-testing-workflow.md).
const tripDelayEnv = "UNEASY_DB_TRIP_DELAY"

// dbQueryTracer is the per-request statement counter the dev server runs, or nil. It is nil
// outside dev whatever the delay says: production has no counter and no way to slow its own
// database down. A delay that is empty, not a duration or not positive is no delay.
func dbQueryTracer(dev bool, delay string) pgx.QueryTracer {
	if !dev {
		return nil
	}
	d, err := time.ParseDuration(delay)
	if err != nil || d < 0 {
		d = 0
	}
	return appMiddleware.QueryTracer{Delay: d}
}
