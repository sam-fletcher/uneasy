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
)

// poolMaxConnIdleTime closes pool connections that sit unused, rather than
// pgx's 30-minute default. A serverless Postgres (e.g. Neon) suspends after
// ~5 idle minutes and severs open connections when it does; closing ours
// first means the pool isn't holding dead connections through a quiet
// stretch. The pool reopens connections on demand.
const poolMaxConnIdleTime = 2 * time.Minute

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
	if devMode || devRoutesEnabled() {
		dbTracer.Inner = appMiddleware.QueryTracer{}
	}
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
	go notifyTicker(logger, store, newBackupWatch(logger, store))

	manager := hub.NewManager()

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
	// auto-reconnect (see frontend/src/lib/ws.ts).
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

	logger.Info("shutdown signal received, draining requests")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), timeOutShutdown)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("graceful shutdown: %w", err)
	}
	logger.Info("server stopped")
	return nil
}

// setupRouter creates and configures the HTTP router with all middleware and routes.
//
//nolint:funlen // route table; one line per endpoint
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

	// API routes — all behind the cookie-auth middleware.
	r.Route("/api", func(r chi.Router) {
		if devMode || devRoutesEnabled() {
			// One "db trace" debug line per API request (queries=N db_ms=X).
			// Above EnsureSession so the auth lookups count. Only the pool
			// tracer set in runServer feeds it, so this is dev-only too.
			r.Use(appMiddleware.QueryTraceLog(logger))
		}
		r.Use(appMiddleware.EnsureSession(store.Q))

		// WebSocket — long-lived, must run outside any per-request timeout.
		// Registered before the timeout-bearing group below.
		r.Get("/tables/{id}/ws", handler.WebSocket(store, manager, wsOriginPatterns))

		// Everything else: short-lived HTTP requests under a request timeout
		// so a misbehaving client can't tie up a goroutine indefinitely.
		r.Group(func(r chi.Router) {
			r.Use(chimiddleware.Timeout(timeOutReqest))
			// gzip the JSON responses. Scoped to this group rather than the
			// outer /api Route for the same reason as the timeout: the
			// WebSocket route must not run under it. chi's
			// compressResponseWriter does forward Hijack to the underlying
			// writer, so wrapping the upgrade would probably work — but
			// "probably" is a bad bet against a broken upgrade taking every
			// live table down, and the 101 response has no body to compress
			// anyway.
			r.Use(chimiddleware.Compress(compressLevel))
			// Body size cap. Scoped to this group (not the outer /api Route)
			// so the WebSocket route above is unaffected.
			r.Use(appMiddleware.BodyLimit)
			// Announces every plan change a request saved, once, after it ends.
			r.Use(handler.AnnouncePlanChanges(store, manager))

			// Accounts & sessions
			r.With(credentialLimiter).Post("/accounts", handler.CreateAccount(store))
			r.Get("/accounts/me", handler.GetMe())
			r.Patch("/accounts/me", handler.UpdateMe(store))
			r.Get("/accounts/me/tables", handler.ListMyTables(store, manager))
			r.With(credentialLimiter).Post("/sessions", handler.CreateSession(store))
			r.Delete("/sessions", handler.DeleteSession(store))

			// Passkeys (handler/passkeys.go). The three begins share the
			// credential limiter: each holds a challenge in memory, and each
			// finish needs a begin. Register's is signed in, but anyone can
			// sign up, so it is limited like the others.
			r.With(credentialLimiter).Post("/passkeys/signup/begin", handler.BeginPasskeySignup(store))
			r.Post("/passkeys/signup/finish", handler.FinishPasskeySignup(store))
			r.With(credentialLimiter).Post("/passkeys/login/begin", handler.BeginPasskeyLogin())
			r.Post("/passkeys/login/finish", handler.FinishPasskeyLogin(store))
			r.With(credentialLimiter).Post("/passkeys/register/begin", handler.BeginPasskeyRegistration(store))
			r.Post("/passkeys/register/finish", handler.FinishPasskeyRegistration(store))
			r.Get("/passkeys", handler.ListPasskeys(store))
			r.Delete("/passkeys/{id}", handler.DeletePasskey(store))

			// Web push (adr/NOTIFICATIONS_PLAN.md Session 3)
			r.Post("/push-subscriptions", handler.CreatePushSubscription(store))
			r.Delete("/push-subscriptions", handler.DeletePushSubscription(store))

			// Feedback & password-reset intake (adr/FEEDBACK_AND_RESET_PLAN.md).
			// CreateFeedback is session-authed (checks AccountFromContext itself,
			// like GetMe/UpdateMe above); the reset-request endpoint is logged-out
			// by design — the requester is precisely the person who can't log in —
			// so it shares the credential endpoints' IP rate limit instead.
			r.Post("/feedback", handler.CreateFeedback(store, handler.NotifyDiscord))
			r.With(credentialLimiter).Post("/reset-requests", handler.CreateResetRequest(store, handler.NotifyDiscord))
			r.With(credentialLimiter).Post("/password-resets", handler.CreatePasswordReset(store))

			// Render-crash reports (handler/render_crash.go). Session-authed like
			// /feedback, and rate-limited by its own table count, not the feedback one.
			r.Post("/render-crashes", handler.CreateRenderCrashReport(store))

			// Dev-only routes — gated by UNEASY_DEV=1. Never mount in prod.
			if devRoutesEnabled() {
				logger.Warn("dev routes are MOUNTED — never run this in production")
				r.Post("/dev/login", handler.DevLogin(store))
				r.Post("/dev/seed", handler.DevSeed(store))
				r.Post("/dev/advance-row", handler.DevAdvanceRow(store, manager))
				r.Post("/dev/force-roll", handler.DevForceRoll(store, manager))
				r.Post("/dev/crown", handler.DevCrown(store, manager))
				r.Post("/dev/take-asset", handler.DevTakeAsset(store, manager))
				r.Post("/dev/tear-marginalia", handler.DevTearMarginalia(store, manager))
				r.Post("/dev/delete-game", handler.DevDeleteGame(store))
				r.Post("/dev/tables/{id}/assets", handler.DevCreateAsset(store, manager))
				r.Post("/dev/assets/{assetId}/leverage", handler.DevLeverageAsset(store, manager))
			} else {
				logger.Info("dev routes are OFF")
			}

			// Tables (creation, join, info)
			r.Post("/tables", handler.CreateTable(store, manager))
			r.Post("/tables/join", handler.JoinTable(store, manager))
			r.Get("/tables/{id}", handler.GetTable(store))
			r.Get("/tables/{id}/state", handler.GetGameState(store))
			r.Post("/tables/{id}/activity", handler.TouchActivity(store))
			r.Post("/tables/{id}/reminder-mute", handler.SetReminderMute(store))

			// Phase transitions (facilitator actions)
			r.Post("/tables/{id}/start-prologue", handler.StartPrologue(store, manager))
			r.Post("/tables/{id}/endgame", handler.SetEndgameMode(store, manager))

			// The endgame-mode table vote at the row 7 → 8 boundary
			// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md). Two routes, no third —
			// there is deliberately no facilitator close/force/skip.
			r.Get("/tables/{id}/ending-vote", handler.GetEndingVote(store))
			r.Post("/tables/{id}/ending-vote", handler.CastEndingVote(store, manager))

			// Shake-Up (Phase 4c)
			r.Get("/tables/{id}/shake-up", handler.GetShakeUp(store))
			r.Post("/tables/{id}/shake-up/spend", handler.ShakeUpAnnounce(store, manager))
			r.Post("/tables/{id}/shake-up/pick", handler.ShakeUpPick(store, manager))
			r.Post("/tables/{id}/shake-up/withdraw", handler.ShakeUpWithdraw(store, manager))
			r.Post("/tables/{id}/shake-up/commit", handler.ShakeUpCommit(store, manager))

			// Tone-setting
			r.Get("/tables/{id}/tone", handler.ListToneTopics(store))
			r.Put("/tables/{id}/tone/{topicId}", handler.UpdateToneTopic(store, manager))
			r.Post("/tables/{id}/tone", handler.AddToneTopic(store, manager))

			// Rankings (read-only; ranking flow lives under /prologue/*)
			r.Get("/tables/{id}/rankings", handler.GetRankings(store))

			// Structured prologue (Phase 4b)
			r.Get("/tables/{id}/prologue/sheets", handler.GetPrologueSheets(store))
			r.Get("/tables/{id}/prologue/cards", handler.GetPrologueCards(store))
			r.Get("/tables/{id}/prologue/card-suggestions", handler.GetPrologueCardSuggestions(store))
			r.Post("/tables/{id}/prologue/choose", handler.ChoosePrologue(store, manager))
			r.Post("/tables/{id}/prologue/place-set-asides", handler.PlaceSetAsidesGone())
			r.Post("/tables/{id}/prologue/extra-peer", handler.CreateExtraPeer(store, manager))
			r.Get("/tables/{id}/prologue/ranking-state", handler.GetPrologueRankingState(store))
			r.Post("/tables/{id}/prologue/committed-hearts", handler.CommitTrackHearts(store, manager))
			r.Post("/tables/{id}/prologue/done", handler.SetPrologueDone(store, manager))
			r.Post("/tables/{id}/prologue/closing-ready", handler.ClosingReady(store, manager))

			// Assets (list on the table; per-asset actions by asset ID)
			r.Get("/tables/{id}/assets", handler.ListAssets(store))
			r.Get("/tables/{id}/asset-suggestions", handler.GetAssetSuggestions(store))
			r.Get("/tables/{id}/secrets/visible", handler.ListVisibleSecretsForGame(store))
			r.Post("/tables/{id}/replace-main-character", handler.ReplaceMainCharacterWithNewPeer(store, manager))

			r.Route("/assets/{assetId}", func(r chi.Router) {
				r.Put("/", handler.UpdateAsset(store, manager))
				r.Post("/marginalia", handler.AddMarginalia(store, manager))
				r.Put("/marginalia/{pos}", handler.UpdateMarginalia(store, manager))
				r.Post("/secrets", handler.WriteSecret(store, manager))
				r.Get("/secrets", handler.GetSecrets(store))
			})

			// Laws & rumors (long-form narrative records written by players)
			r.Get("/tables/{id}/laws", handler.ListLaws(store))
			r.Patch("/laws/{lawId}", handler.UpdateLaw(store, manager))
			r.Get("/tables/{id}/rumors", handler.ListRumors(store))
			r.Get("/tables/{id}/seen", handler.GetSeenMarkers(store))
			r.Put("/tables/{id}/seen/laws", handler.MarkLawsSeen(store))
			r.Put("/tables/{id}/seen/rumors", handler.MarkRumorsSeen(store))
			r.Put("/tables/{id}/seen/rankings", handler.MarkRankingsSeen(store))
			r.Put("/tables/{id}/seen/tones", handler.MarkTonesSeen(store))
			// The blue dot on changed assets (migration 069): the caller's own
			// unseen changes, and the card and chip markers that clear them.
			r.Get("/tables/{id}/seen/assets", handler.GetAssetNews(store))
			r.Put("/tables/{id}/seen/assets/{assetId}", handler.MarkAssetSeen(store))
			r.Put("/tables/{id}/seen/retinues/{playerId}", handler.MarkRetinueSeen(store))
			r.Patch("/rumors/{rumorId}", handler.UpdateRumor(store, manager))

			// Public record + scene threading
			r.Get("/tables/{id}/record", handler.GetFullRecord(store))
			r.Get("/tables/{id}/posts", handler.ListGamePosts(store))
			r.Post("/tables/{id}/posts", handler.CreatePlayerPost(store, manager))
			r.Patch("/tables/{id}/posts/{postID}", handler.EditPlayerPost(store, manager))
			r.Get("/tables/{id}/posts/anchor", handler.GetPostAnchor(store))
			r.Put("/tables/{id}/read-marker", handler.UpdateReadMarker(store))
			r.Post("/tables/{id}/read-marker/rewind", handler.RewindReadMarker(store))
			r.Post("/tables/{id}/rows/{row}/summary", handler.CreateSceneEntry(store, manager))

			// Scenes (SCENES_PLAN.md)
			r.Post("/tables/{id}/scenes", handler.CreateScene(store, manager))
			r.Get("/tables/{id}/scenes/active", handler.GetActiveSceneHandler(store))
			r.Get("/tables/{id}/scene-ideas", handler.GetSceneIdeas(store))
			r.Post("/tables/{id}/scenes/{sid}/claim-peer", handler.ClaimScenePeer(store, manager))

			// Turn structure (Phase 2d)
			r.Post("/tables/{id}/end-scene", handler.EndScene(store, manager))
			r.Post("/tables/{id}/refresh-assets", handler.RefreshAssets(store, manager))
			r.Post("/tables/{id}/pass-focus", handler.PassFocus(store, manager))

			// Dice rolls (Phase 2e)
			r.Get("/tables/{id}/rolls/active", handler.GetActiveRollForGame(store))
			r.Post("/tables/{id}/rolls", handler.CreateRoll(store, manager))
			r.Get("/tables/{id}/banked-dice", handler.ListBankedDice(store))
			r.Route("/rolls/{rollId}", func(r chi.Router) {
				r.Get("/", handler.GetRoll(store))
				r.Post("/leverage", handler.LeverageRoll(store, manager))
				r.Post("/call-vote", handler.CallVote(store, manager))
				r.Post("/skip-vote", handler.SkipVote(store, manager))
				r.Post("/vote", handler.Vote(store, manager))
				r.Post("/intent", handler.SetIntent(store, manager))
				r.Post("/ready", handler.SetReady(store, manager))
				r.Post("/use-banked-die", handler.UseBankedDie(store, manager))
			})

			// Simultaneous reveals (Phase 3c)
			r.Route("/reveals/{revealId}", func(r chi.Router) {
				r.Get("/", handler.GetReveal(store))
				r.Post("/submit", handler.SubmitReveal(store, manager))
			})

			// Make War — read-side war state
			r.Get("/tables/{id}/wars", handler.ListWars(store))

			// Plans (Phase 3a+)
			r.Get("/tables/{id}/plans", handler.ListPlans(store))
			r.Get("/tables/{id}/plan-tokens", handler.ListPlanTokens(store))
			r.Get("/tables/{id}/plan-eligibility", handler.PlanEligibility(store))
			r.Post("/tables/{id}/prepare-plan", handler.PreparePlan(store, manager))
			r.Route("/plans/{planId}", func(r chi.Router) {
				// A plan paused for a re-aim (its prepare-time target is gone) refuses
				// every mutating route except the re-aim itself — see plan_reaim.go.
				r.Use(handler.ReAimOwedGuard(store))
				r.Get("/", handler.GetPlan(store))
				r.Get("/reaim", handler.GetReAim(store))
				r.Post("/reaim", handler.ReAim(store, manager))
				r.Get("/duel-state", handler.GetDuelState(store))
				r.Get("/war-state", handler.GetWarState(store))
				r.Get("/liaise-look-marks", handler.GetLiaiseLookMarks(store))
				r.Post("/resolve", handler.ResolvePlan(store, manager))
				r.Post("/make-choice", handler.MakeChoice(store, manager))
				r.Post("/complete", handler.CompletePlan(store, manager))
				// Mount plan-type-specific routes from the registry (e.g. fair-trade,
				// messy-break for Exchange Courtiers; future plans add their own).
				// Every handler's extra routes share this one flat path namespace,
				// so two plans registering the same key would silently shadow each
				// other (the symptom: one plan's request hitting another's handler).
				// Guard against it at startup: seed with the core per-plan routes and
				// panic on any collision so the conflict surfaces at boot, not in a
				// confusing 4xx mid-game.
				deps := &handler.PlanDeps{Store: store, Manager: manager}
				const coreRouteOwner = "core" // not a plan; the shared per-plan routes
				routeOwner := map[string]string{
					"":            coreRouteOwner, // POST /plans/{planId}
					"complete":    coreRouteOwner,
					"make-choice": coreRouteOwner,
					"resolve":     coreRouteOwner,
					"reaim":       coreRouteOwner,
				}
				for pt, h := range handler.AllHandlers() {
					for route, fn := range h.ExtraRoutes(deps) {
						if owner, dup := routeOwner[route]; dup {
							panic(fmt.Sprintf(
								"duplicate plan extra-route %q: registered by both %s and %s",
								route, owner, pt))
						}
						routeOwner[route] = string(pt)
						r.Post("/"+route, fn)
					}
				}
			})
		}) // end timeout-bearing group
	})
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

// notifyTickInterval is how often notifyTicker reconciles pending_notifications
// against the current waitee set and sends whichever rows are past due_at
// (adr/NOTIFICATIONS_PLAN.md Session 3).
//
// This was time.Minute until the 2026-07-12 post-deploy finding
// (adr/PUBLIC_LAUNCH_PLAN.md "Post-deploy finding"): a query every 60s never
// lets Neon's 5-minute idle timer fire, so the free-tier compute never
// suspends — ~730 h/mo × 0.25 CU ≈ 182 CU-hr, blowing the 100 CU-hr/mo free
// cap around day 16–17. At 30 minutes the compute wakes for the query, holds
// ~5 min for the idle timer, then suspends for the rest of the interval —
// roughly 10 min awake per hour ≈ 30 CU-hr/mo, comfortably inside the cap
// with headroom for real player traffic on top.
//
// The cost is staleness: reconcileWaitees only starts a waitee's timer on the
// tick after they actually block, and sendDueNotifications only checks
// due_at on a tick too, so a blocked player can wait up to ~2×
// notifyTickInterval past their chosen cadence before a push actually goes
// out (worst case ~2h of slop on the fastest "1 hour" cadence option). That's
// a real, user-visible degradation versus the old ±59s, but these are
// best-effort reminders, not a delivery SLA, and the cadence options are all
// hour-scale — accepted as the trade for not exhausting the DB budget.
const notifyTickInterval = 30 * time.Minute

// notifyTicker runs RunNotificationTick every notifyTickInterval for the
// life of the process, the same reconcile+send pass every tick — no
// separate hooks in mutation handlers to keep in sync (see the plan's
// rationale).
//
// The daily backup-overdue check rides on the same tick (ops.BackupWatch): the
// tick already wakes the database, so the check adds no wake-up of its own.
func notifyTicker(logger *slog.Logger, store *db.Store, backups *ops.BackupWatch) {
	ticker := time.NewTicker(notifyTickInterval)
	defer ticker.Stop()
	for range ticker.C {
		handler.RunNotificationTick(context.Background(), store, logger)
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
