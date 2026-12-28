package handler

import (
	"fmt"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	chimiddleware "github.com/go-chi/chi/v5/middleware"

	"uneasy/db"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
)

// RouteConfig is everything Mount needs. Store and Manager are required; every other
// field is optional, and its zero value is what a test wants: no extra wrapper, no dev
// routes, any WebSocket origin.
//
// The optional fields exist because they differ between the deployed server and a test,
// not because the route table does. The table itself (which paths, which handlers,
// which group each sits in) is the same in both: it lives in Mount and nowhere else.
type RouteConfig struct {
	Store   *db.Store
	Manager *hub.Manager

	// WSOriginPatterns are the Origin hosts the table WebSocket accepts. Empty means any.
	WSOriginPatterns []string

	// DevRoutes mounts the /api/dev/* shortcuts (UNEASY_DEV=1). Never set in production.
	DevRoutes bool

	// QueryTrace, if set, wraps every /api request above the session lookup, so the
	// auth queries are counted. Dev only.
	QueryTrace func(http.Handler) http.Handler

	// CredentialLimit, if set, rate-limits the credential routes (signup, login, the
	// password-reset routes and the passkey begins), one bucket per client IP. It needs
	// a client IP the server's outer middleware resolves, which a test router lacks.
	CredentialLimit func(http.Handler) http.Handler

	// RequestTimeout and CompressLevel, when positive, wrap the short-lived HTTP routes
	// (not the WebSocket) in a deadline and in gzip.
	RequestTimeout time.Duration
	CompressLevel  int
}

// Mount registers the whole API on r under /api: the session lookup, the WebSocket, and
// every HTTP route, in the groups and the middleware order the deployed server runs
// them in. cmd/server calls it, and so do the integration tests, so a route a test can
// reach is a route the deployment serves and the other way round. A route added here is
// mounted in every harness at once; there is no second list to forget it in.
//
// cmd/server's TestRouteTable_MatchesRecordedList walks the result, with each route's
// middleware, against a recorded list.
//
//nolint:funlen // route table; one line per endpoint
func Mount(r chi.Router, cfg RouteConfig) {
	store, manager := cfg.Store, cfg.Manager
	wsOriginPatterns := cfg.WSOriginPatterns
	if len(wsOriginPatterns) == 0 {
		wsOriginPatterns = []string{"*"}
	}
	credentialLimit := cfg.CredentialLimit
	if credentialLimit == nil {
		credentialLimit = func(next http.Handler) http.Handler { return next }
	}

	// API routes — all behind the cookie-auth middleware.
	r.Route("/api", func(r chi.Router) {
		if cfg.QueryTrace != nil {
			// One "db trace" debug line per API request (queries=N db_ms=X).
			// Above EnsureSession so the auth lookups count. Only the pool
			// tracer set in runServer feeds it, so this is dev-only too.
			r.Use(cfg.QueryTrace)
		}
		r.Use(appMiddleware.EnsureSession(store.Q))

		// WebSocket — long-lived, must run outside any per-request timeout.
		// Registered before the timeout-bearing group below.
		r.Get("/tables/{id}/ws", WebSocket(store, manager, wsOriginPatterns))

		// Everything else: short-lived HTTP requests under a request timeout
		// so a misbehaving client can't tie up a goroutine indefinitely.
		r.Group(func(r chi.Router) {
			// A move runs to its end when the player's connection goes: it is cut loose from the
			// client here, and the timeout below sets its deadline on what is left, so it still
			// stops at the usual limit. Reads keep the client's own context.
			r.Use(appMiddleware.MovesOutliveTheConnection)
			if cfg.RequestTimeout > 0 {
				r.Use(chimiddleware.Timeout(cfg.RequestTimeout))
			}
			// gzip the JSON responses. Scoped to this group rather than the
			// outer /api Route for the same reason as the timeout: the
			// WebSocket route must not run under it. chi's
			// compressResponseWriter does forward Hijack to the underlying
			// writer, so wrapping the upgrade would probably work — but
			// "probably" is a bad bet against a broken upgrade taking every
			// live table down, and the 101 response has no body to compress
			// anyway.
			if cfg.CompressLevel > 0 {
				r.Use(chimiddleware.Compress(cfg.CompressLevel))
			}
			// Body size cap. Scoped to this group (not the outer /api Route)
			// so the WebSocket route above is unaffected.
			r.Use(appMiddleware.BodyLimit)
			// A move ends the mute its player had on that table, and is remembered for
			// the reminder check (handler/move_ends_mute.go).
			// Outside the outbox below, so the table hears the move without waiting for it.
			r.Use(EndMuteOnMove(store, manager))
			// What a move says goes out as one message, once the move's work is done
			// (hub/outbox.go, ADR-010). Outside the announcer below: the announcer sends
			// after the route has returned, and the outbox must still be open then.
			r.Use(JoinOutbox)
			// Announces every plan change a request saved, once, after it ends.
			r.Use(AnnouncePlanChanges(store, manager))

			// Accounts & sessions
			r.With(credentialLimit).Post("/accounts", CreateAccount(store))
			r.Get("/accounts/me", GetMe(store))
			r.Patch("/accounts/me", UpdateMe(store))
			r.Get("/accounts/me/tables", ListMyTables(store, manager))
			r.Post("/accounts/me/reminder-mute", SetMuteEveryTable(store))
			r.With(credentialLimit).Post("/sessions", CreateSession(store))
			r.Delete("/sessions", DeleteSession(store))

			// Passkeys (handler/passkeys.go). The three begins share the
			// credential limiter: each holds a challenge in memory, and each
			// finish needs a begin. Register's is signed in, but anyone can
			// sign up, so it is limited like the others.
			r.With(credentialLimit).Post("/passkeys/signup/begin", BeginPasskeySignup(store))
			r.Post("/passkeys/signup/finish", FinishPasskeySignup(store))
			r.With(credentialLimit).Post("/passkeys/login/begin", BeginPasskeyLogin())
			r.Post("/passkeys/login/finish", FinishPasskeyLogin(store))
			r.With(credentialLimit).Post("/passkeys/register/begin", BeginPasskeyRegistration(store))
			r.Post("/passkeys/register/finish", FinishPasskeyRegistration(store))
			r.Get("/passkeys", ListPasskeys(store))
			r.Delete("/passkeys/{id}", DeletePasskey(store))

			// Web push (adr/NOTIFICATIONS_PLAN.md Session 3)
			r.Post("/push-subscriptions", CreatePushSubscription(store))
			r.Delete("/push-subscriptions", DeletePushSubscription(store))
			r.Post("/push-subscriptions/test", CreatePushTest(store))

			// Feedback & password-reset intake (adr/FEEDBACK_AND_RESET_PLAN.md).
			// CreateFeedback is session-authed (calls requireAccount itself,
			// like GetMe/UpdateMe above); the reset-request endpoint is logged-out
			// by design — the requester is precisely the person who can't log in —
			// so it shares the credential endpoints' IP rate limit instead.
			r.Post("/feedback", CreateFeedback(store, NotifyDiscord))
			r.With(credentialLimit).Post("/reset-requests", CreateResetRequest(store, NotifyDiscord))
			r.With(credentialLimit).Post("/password-resets", CreatePasswordReset(store))

			// Render-crash reports (handler/render_crash.go). Session-authed like
			// /feedback, and rate-limited by its own table count, not the feedback one.
			r.Post("/render-crashes", CreateRenderCrashReport(store))

			// Dev-only routes — gated by UNEASY_DEV=1. Never mount in prod.
			if cfg.DevRoutes {
				r.Post("/dev/login", DevLogin(store))
				r.Post("/dev/seed", DevSeed(store))
				r.Post("/dev/advance-row", DevAdvanceRow(store, manager))
				r.Post("/dev/force-roll", DevForceRoll(store, manager))
				r.Post("/dev/stick-roll", DevStickRoll(store, manager))
				r.Post("/dev/forget-choice", DevForgetChoice(store, manager))
				r.Post("/dev/crown", DevCrown(store, manager))
				r.Post("/dev/take-asset", DevTakeAsset(store, manager))
				r.Post("/dev/tear-marginalia", DevTearMarginalia(store, manager))
				r.Post("/dev/delete-game", DevDeleteGame(store))
				r.Post("/dev/tables/{id}/assets", DevCreateAsset(store, manager))
				r.Post("/dev/assets/{assetId}/leverage", DevLeverageAsset(store, manager))
			}

			// Tables (creation, join, info)
			r.Post("/tables", CreateTable(store, manager))
			r.Post("/tables/join", JoinTable(store, manager))
			r.Get("/tables/{id}", GetTable(store))
			r.Get("/tables/{id}/state", GetGameState(store))
			r.Post("/tables/{id}/activity", TouchActivity(store))
			r.Post("/tables/{id}/reminder-mute", SetReminderMute(store))
			r.Post("/tables/{id}/reminder-restart", RestartReminders(store))

			// Phase transitions (facilitator actions)
			r.Post("/tables/{id}/start-prologue", StartPrologue(store, manager))
			r.Post("/tables/{id}/endgame", SetEndgameMode(store, manager))

			// The endgame-mode table vote at the row 7 → 8 boundary
			// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md). Two routes, no third —
			// there is deliberately no facilitator close/force/skip.
			r.Get("/tables/{id}/ending-vote", GetEndingVote(store))
			r.Post("/tables/{id}/ending-vote", CastEndingVote(store, manager))

			// Shake-Up (Phase 4c)
			r.Get("/tables/{id}/shake-up", GetShakeUp(store))
			r.Post("/tables/{id}/shake-up/spend", ShakeUpAnnounce(store, manager))
			r.Post("/tables/{id}/shake-up/pick", ShakeUpPick(store, manager))
			r.Post("/tables/{id}/shake-up/withdraw", ShakeUpWithdraw(store, manager))
			r.Post("/tables/{id}/shake-up/commit", ShakeUpCommit(store, manager))

			// Tone-setting
			r.Get("/tables/{id}/tone", ListToneTopics(store))
			r.Put("/tables/{id}/tone/{topicId}", UpdateToneTopic(store, manager))
			r.Post("/tables/{id}/tone", AddToneTopic(store, manager))

			// Rankings (read-only; ranking flow lives under /prologue/*)
			r.Get("/tables/{id}/rankings", GetRankings(store))

			// Structured prologue (Phase 4b)
			r.Get("/tables/{id}/prologue/sheets", GetPrologueSheets(store))
			r.Get("/tables/{id}/prologue/cards", GetPrologueCards(store))
			r.Get("/tables/{id}/prologue/card-suggestions", GetPrologueCardSuggestions(store))
			r.Post("/tables/{id}/prologue/choose", ChoosePrologue(store, manager))
			r.Post("/tables/{id}/prologue/place-set-asides", PlaceSetAsidesGone())
			// Removed by the points ranking; a tab open across the deploy still calls them.
			r.Post("/tables/{id}/prologue/committed-hearts", PrologueDeclarationGone())
			r.Post("/tables/{id}/prologue/done", PrologueDeclarationGone())
			r.Get("/tables/{id}/prologue/ranking-state", PrologueDeclarationGone())
			r.Post("/tables/{id}/prologue/extra-peer", CreateExtraPeer(store, manager))
			r.Get("/tables/{id}/prologue/closing-state", GetPrologueClosingState(store))
			r.Post("/tables/{id}/prologue/closing-ready", ClosingReady(store, manager))

			// Assets (list on the table; per-asset actions by asset ID)
			r.Get("/tables/{id}/assets", ListAssets(store))
			r.Get("/tables/{id}/asset-suggestions", GetAssetSuggestions(store))
			r.Get("/tables/{id}/secrets/visible", ListVisibleSecretsForGame(store))
			r.Post("/tables/{id}/replace-main-character", ReplaceMainCharacterWithNewPeer(store, manager))

			r.Route("/assets/{assetId}", func(r chi.Router) {
				r.Put("/", UpdateAsset(store, manager))
				r.Post("/marginalia", AddMarginalia(store, manager))
				r.Put("/marginalia/{pos}", UpdateMarginalia(store, manager))
				r.Post("/secrets", WriteSecret(store, manager))
				r.Get("/secrets", GetSecrets(store))
				r.Put("/secrets/{secretId}", ReviseSecret(store, manager))
			})

			// Laws & rumors (long-form narrative records written by players)
			r.Get("/tables/{id}/laws", ListLaws(store))
			r.Patch("/laws/{lawId}", UpdateLaw(store, manager))
			r.Get("/tables/{id}/rumors", ListRumors(store))
			r.Get("/tables/{id}/seen", GetSeenMarkers(store))
			r.Put("/tables/{id}/seen/laws", MarkLawsSeen(store))
			r.Put("/tables/{id}/seen/rumors", MarkRumorsSeen(store))
			r.Put("/tables/{id}/seen/rankings", MarkRankingsSeen(store))
			r.Put("/tables/{id}/seen/tones", MarkTonesSeen(store))
			// The blue dot on changed assets (migration 069): the caller's own
			// unseen changes, and the card and chip markers that clear them.
			r.Get("/tables/{id}/seen/assets", GetAssetNews(store))
			r.Put("/tables/{id}/seen/assets/{assetId}", MarkAssetSeen(store))
			r.Put("/tables/{id}/seen/retinues/{playerId}", MarkRetinueSeen(store))
			r.Patch("/rumors/{rumorId}", UpdateRumor(store, manager))
			r.Patch("/truths/{truthId}", UpdateTruth(store, manager))
			r.Get("/tables/{id}/record/editable", GetRecordEditable(store))

			// Public record + scene threading
			r.Get("/tables/{id}/record", GetFullRecord(store))
			r.Get("/tables/{id}/posts", ListGamePosts(store))
			r.Post("/tables/{id}/posts", CreatePlayerPost(store, manager))
			r.Patch("/tables/{id}/posts/{postID}", EditPlayerPost(store, manager))
			r.Delete("/tables/{id}/posts/{postID}", DeletePlayerPost(store, manager))
			r.Get("/tables/{id}/posts/anchor", GetPostAnchor(store))
			r.Put("/tables/{id}/read-marker", UpdateReadMarker(store))
			r.Post("/tables/{id}/read-marker/rewind", RewindReadMarker(store))
			r.Post("/tables/{id}/rows/{row}/summary", CreateSceneEntry(store, manager))

			// Scenes (SCENES_PLAN.md)
			r.Post("/tables/{id}/scenes", CreateScene(store, manager))
			r.Get("/tables/{id}/scenes/active", GetActiveSceneHandler(store))
			r.Get("/tables/{id}/scene-ideas", GetSceneIdeas(store))
			r.Post("/tables/{id}/scenes/{sid}/claim-peer", ClaimScenePeer(store, manager))
			r.Post("/tables/{id}/scenes/{sid}/answer", AnswerScene(store, manager))

			// Turn structure (Phase 2d)
			r.Post("/tables/{id}/end-scene", EndScene(store, manager))
			r.Post("/tables/{id}/refresh-assets", RefreshAssets(store, manager))
			r.Post("/tables/{id}/pass-focus", PassFocus(store, manager))

			// Dice rolls (Phase 2e)
			r.Get("/tables/{id}/rolls/active", GetActiveRollForGame(store))
			// Who has seen which roll (migration 094, handler/roll_seen.go).
			r.Get("/tables/{id}/rolls/waiting", GetWaitingRoll(store))
			r.Get("/tables/{id}/seen/rolls", GetUnseenRolls(store))
			r.Put("/tables/{id}/seen/rolls/{rollId}", MarkRollSeen(store))
			r.Get("/tables/{id}/banked-dice", ListBankedDice(store))
			r.Route("/rolls/{rollId}", func(r chi.Router) {
				r.Get("/", GetRoll(store))
				r.Post("/leverage", LeverageRoll(store, manager))
				r.Post("/call-vote", CallVote(store, manager))
				r.Post("/skip-vote", SkipVote(store, manager))
				r.Post("/vote", Vote(store, manager))
				r.Post("/intent", SetIntent(store, manager))
				r.Post("/ready", SetReady(store, manager))
				r.Post("/use-banked-die", UseBankedDie(store, manager))
			})

			// Simultaneous reveals (Phase 3c)
			r.Route("/reveals/{revealId}", func(r chi.Router) {
				r.Get("/", GetReveal(store))
				r.Post("/submit", SubmitReveal(store, manager))
			})

			// Make War — read-side war state
			r.Get("/tables/{id}/wars", ListWars(store))

			// Delayed newcomers (Make Introductions' mar)
			r.Post("/late-arrivals/{arrivalId}/arrive", LateArrivalArrive(store, manager))

			// Plans (Phase 3a+)
			r.Get("/tables/{id}/plans", ListPlans(store))
			r.Get("/tables/{id}/plan-tokens", ListPlanTokens(store))
			r.Get("/tables/{id}/plan-eligibility", PlanEligibility(store))
			r.Post("/tables/{id}/prepare-plan", PreparePlan(store, manager))
			r.Route("/plans/{planId}", func(r chi.Router) {
				// A plan paused for a re-aim (its prepare-time target is gone) refuses
				// every mutating route except the re-aim itself — see plan_reaim.go.
				r.Use(ReAimOwedGuard(store))
				r.Get("/", GetPlan(store))
				r.Get("/reaim", GetReAim(store))
				r.Post("/reaim", ReAim(store, manager))
				r.Get("/duel-state", GetDuelState(store))
				r.Get("/war-state", GetWarState(store))
				r.Get("/liaise-look-marks", GetLiaiseLookMarks(store))
				r.Get("/seek-reveal-marks", GetSeekRevealMarks(store))
				r.Post("/resolve", ResolvePlan(store, manager))
				r.Post("/make-choice", MakeChoice(store, manager))
				r.Post("/complete", CompletePlan(store, manager))
				// Mount plan-type-specific routes from the registry (e.g. fair-trade,
				// messy-break for Exchange Courtiers; future plans add their own).
				// Every handler's extra routes share this one flat path namespace,
				// so two plans registering the same key would silently shadow each
				// other (the symptom: one plan's request hitting another's handler).
				// Guard against it at startup: seed with the core per-plan routes and
				// panic on any collision so the conflict surfaces at boot, not in a
				// confusing 4xx mid-game. Prefix a new plan-specific key with the
				// plan's initials (seek-cast-roll, sp-cast-roll, sr-cast-roll):
				// Chronicle Histories already holds the bare cast-roll.
				deps := &PlanDeps{Store: store, Manager: manager}
				const coreRouteOwner = "core" // not a plan; the shared per-plan routes
				routeOwner := map[string]string{
					"":            coreRouteOwner, // POST /plans/{planId}
					"complete":    coreRouteOwner,
					"make-choice": coreRouteOwner,
					"resolve":     coreRouteOwner,
					"reaim":       coreRouteOwner,
				}
				for pt, h := range AllHandlers() {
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
}
