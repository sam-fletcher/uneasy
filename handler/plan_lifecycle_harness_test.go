//go:build integration

// handler/plan_lifecycle_harness_test.go — shared end-to-end harness for
// driving a single plan from prepare through complete.
//
// Most plans share the same lifecycle:
//
//	prepare → (rows advance) → kickoff resolution → roll resolves →
//	make-choice → complete.
//
// Tests that exercise that lifecycle were missing for 11 of the 12 plans
// (only Make Demands had end-to-end coverage). This harness lets each
// plan get its own targeted lifecycle test without re-implementing the
// HTTP wiring, session seeding, row-jumping, and roll-forcing each time.
//
// Plans with extra sub-flows (Make Demands drafts, Make War cost-of-battle,
// Festivity multi-guest, Liaise delay-reveal, Duel bouts) layer their own
// route calls on top via `post(...)` — the harness handles the common parts.

package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/hub"
	appMiddleware "uneasy/middleware"
	"uneasy/model"
)

// planLifecycle is a one-game integration harness wiring the real chi router
// for the plan endpoints (prepare-plan, resolve, make-choice, complete) plus
// every registered plan's extra routes. Each player has a seeded session
// cookie so post(i, ...) authenticates as players[i].
type planLifecycle struct {
	t       *testing.T
	pool    *pgxpool.Pool
	q       *dbgen.Queries
	store   *db.Store
	manager *hub.Manager
	tg      testGame
	router  http.Handler
	tokens  []string
}

// newPlanLifecycle spins up a fresh game with n players, mounts the plan
// routes, and seeds one session per player. Returns the harness — caller
// drives it via prepare/resolve/makeChoice/complete (or run).
func newPlanLifecycle(t *testing.T, n int) *planLifecycle {
	t.Helper()
	return newPlanLifecycleOn(t, openTestDB(t), n)
}

// newPlanLifecycleOn is newPlanLifecycle on a caller-supplied pool — the
// query-budget tests pass one whose tracer counts statements
// (openCountingPool) after openTestDB has migrated and truncated the schema.
func newPlanLifecycleOn(t *testing.T, pool *pgxpool.Pool, n int) *planLifecycle {
	t.Helper()
	q := dbgen.New(pool)
	tg := newTestGame(t, q, n)
	store := db.NewStore(pool)
	manager := hub.NewManager()

	tokens := make([]string, n)
	for i, p := range tg.Players {
		tok, err := db.NewCookieToken()
		require.NoError(t, err)
		_, err = q.CreateSession(context.Background(), dbgen.CreateSessionParams{
			Token: tok, AccountID: p.AccountID,
		})
		require.NoError(t, err)
		tokens[i] = tok

		// newTestGame already seeded each player's main character (exactly
		// one — the invariant ComputeRowState and GetMainCharacterByOwner
		// rely on). Add a second, ordinary peer so plan tests that take,
		// break or destroy a peer still leave the owner a peer to prepare
		// with. Never flag it as a main character here.
		_, err = q.CreateAsset(context.Background(), dbgen.CreateAssetParams{
			GameID: tg.Game.ID, OwnerID: p.ID, CreatorID: p.ID,
			AssetType: model.AssetPeer, Name: "Seed peer " + p.DisplayName,
		})
		require.NoError(t, err)
	}

	r := chi.NewRouter()
	r.Use(appMiddleware.EnsureSession(q))
	r.Post("/api/tables/{id}/prepare-plan", PreparePlan(store, manager))
	// A Prologue claim: the held-broadcast table (broadcast_after_commit_integration_test.go)
	// forces one to roll back after its effects have run.
	r.Post("/api/tables/{id}/prologue/choose", ChoosePrologue(store, manager))
	// A player's note on a card asset while the claims are open runs in a transaction too, and
	// the held-broadcast table forces it to roll back.
	r.Post("/api/assets/{assetId}/marginalia", AddMarginalia(store, manager))
	// Pass Focus — step 6 of the row loop — and Refresh Assets, the other half
	// of step 5. Mounted so tests can assert the turn-level gates on them (a
	// preparer may spend neither while their own delay reveal is open) and the
	// guarantee that "refresh nothing" always ends a turn.
	r.Post("/api/tables/{id}/pass-focus", PassFocus(store, manager))
	r.Post("/api/tables/{id}/refresh-assets", RefreshAssets(store, manager))
	r.Get("/api/tables/{id}/asset-suggestions", GetAssetSuggestions(store))
	// The table's WebSocket, so a test can be a connected client and see what the
	// server announces and when (plan_host_festivity_hub_integration_test.go).
	r.Get("/api/tables/{id}/ws", WebSocket(store, manager, []string{"*"}))
	// The two reads every main-event table load makes — mounted for the
	// query-budget tests (query_budget_integration_test.go).
	r.Get("/api/tables/{id}/plan-eligibility", PlanEligibility(store))
	r.Get("/api/tables/{id}/state", GetGameState(store))
	r.Get("/api/tables/{id}/rankings", GetRankings(store))
	r.Get("/api/tables/{id}/wars", ListWars(store))
	// The Laws tab's list and its seen marker — treaties ride with them.
	r.Get("/api/tables/{id}/laws", ListLaws(store))
	r.Put("/api/tables/{id}/seen/laws", MarkLawsSeen(store))
	r.Get("/api/tables/{id}/plans", ListPlans(store))
	// Scene + chat routes — needed by plan-scene lifecycle tests
	// (adr/CHAT_OVERHAUL_PLAN.md Phase 5): posting in/out of character, reading
	// the active scene + peers, and the turn-scene-only end-scene/create-scene
	// pair (used to prove EndScene refuses a plan-scene, and that a normal
	// follow-scene can still be set after one closes).
	r.Post("/api/tables/{id}/posts", CreatePlayerPost(store, manager))
	r.Get("/api/tables/{id}/scenes/active", GetActiveSceneHandler(store))
	r.Post("/api/tables/{id}/scenes", CreateScene(store, manager))
	r.Get("/api/tables/{id}/scene-ideas", GetSceneIdeas(store))
	r.Post("/api/tables/{id}/end-scene", EndScene(store, manager))
	// Simultaneous-reveal submit — needed by variable-delay plans (Clandestinely
	// Liaise, Make War) to assign their row before resolution.
	r.Post("/api/reveals/{revealId}/submit", SubmitReveal(store, manager))
	r.Get("/api/reveals/{revealId}", GetReveal(store))
	r.Route("/api/plans/{planId}", func(rr chi.Router) {
		// Mirrors cmd/server/main.go: the re-aim pause guard and its two routes.
		rr.Use(ReAimOwedGuard(store))
		rr.Get("/reaim", GetReAim(store))
		rr.Post("/reaim", ReAim(store, manager))
		rr.Get("/", GetPlan(store))
		rr.Get("/liaise-look-marks", GetLiaiseLookMarks(store))
		rr.Post("/resolve", ResolvePlan(store, manager))
		rr.Post("/make-choice", MakeChoice(store, manager))
		rr.Post("/complete", CompletePlan(store, manager))
		deps := &PlanDeps{Store: store, Manager: manager}
		for _, h := range AllHandlers() {
			for route, fn := range h.ExtraRoutes(deps) {
				rr.Post("/"+route, fn)
			}
		}
	})
	// Roll endpoints — needed by tests that drive a plan's dice roll through its
	// stage machine directly (e.g. the Make Demands control_leverage timing test
	// asserting the roll waits for the demand winner before resolving).
	r.Route("/api/rolls/{rollId}", func(rr chi.Router) {
		rr.Post("/skip-vote", SkipVote(store, manager))
		rr.Post("/intent", SetIntent(store, manager))
		rr.Post("/leverage", LeverageRoll(store, manager))
		rr.Post("/ready", SetReady(store, manager))
	})

	return &planLifecycle{
		t: t, pool: pool, q: q, store: store, manager: manager,
		tg: tg, router: r, tokens: tokens,
	}
}

// rowState computes the current authoritative RowState for the game — the
// exact value the WaitingOnBar renders off. Lets lifecycle tests assert who the
// bar names at each transition (C3), not just the asset-level side effects.
func (h *planLifecycle) rowState() model.RowState {
	h.t.Helper()
	rs, err := ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
	require.NoError(h.t, err)
	return rs
}

// assertWaitees asserts the row is in kind and blocked on exactly want
// (order-independent). msg is a short label for the transition under test.
func (h *planLifecycle) assertWaitees(msg string, kind model.RowStateKind, want ...int64) {
	h.t.Helper()
	rs := h.rowState()
	assert.Equalf(h.t, kind, rs.Kind, "%s: row-state kind", msg)
	assert.ElementsMatchf(h.t, want, rs.ActingPlayerIDs, "%s: waitees", msg)
}

// post issues an authenticated POST as players[i] and returns the status
// and decoded JSON body (or empty map if the response has no body).
func (h *planLifecycle) post(playerIdx int, path string, body any) (int, map[string]any) {
	h.t.Helper()
	var rdr io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		require.NoError(h.t, err)
		rdr = bytes.NewReader(buf)
	}
	req := httptest.NewRequest(http.MethodPost, path, rdr)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	serveGuarded(h.t, h.router, rec, req)
	out := map[string]any{}
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out
}

// get drives a GET request as the given player and returns the status and
// decoded JSON body.
func (h *planLifecycle) get(playerIdx int, path string) (int, map[string]any) {
	h.t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[playerIdx]})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)
	out := map[string]any{}
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out
}

// prepare drives POST /api/tables/{id}/prepare-plan as the current focus
// player. Asserts 201 and returns the refreshed plan from the DB.
func (h *planLifecycle) prepare(req PreparePlanRequest) dbgen.Plan {
	h.t.Helper()
	focusIdx := h.focusPlayerIdx()
	h.finishTurnScene(focusIdx)
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/prepare-plan"
	code, body := h.post(focusIdx, path, req)
	require.Equalf(h.t, http.StatusCreated, code, "prepare-plan failed: %v", body)
	planBlob, _ := json.Marshal(body["plan"])
	var p dbgen.Plan
	require.NoError(h.t, json.Unmarshal(planBlob, &p))
	refreshed, err := h.q.GetPlanByID(context.Background(), p.ID)
	require.NoError(h.t, err)
	return refreshed
}

// finishTurnScene brings the focus player's turn to the step-5 action: the table
// opens prepare-plan and refresh-assets only once the turn's scene is over
// (post_scene_action), so a test that prepares from a fresh game plays the scene
// first. It writes the scene rows directly, as startTurnScene does, so it adds no
// log lines to the tests that count them, and it does nothing from any state but
// scene_setting or scene_active, so a test that means to prepare from another
// state still meets the gate.
func (h *planLifecycle) finishTurnScene(focusIdx int) {
	h.t.Helper()
	ctx := context.Background()
	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(h.t, err)
	switch rs := h.rowState(); rs.Kind {
	case model.RowStateSceneSetting:
		scene := startTurnScene(h.t, h.q, &game, &h.tg.Players[focusIdx])
		require.NoError(h.t, h.q.EndScene(ctx, scene.ID))
	case model.RowStateSceneActive:
		require.NotNil(h.t, rs.SceneID)
		require.NoError(h.t, h.q.EndScene(ctx, *rs.SceneID))
	}
}

// jumpToRow advances game.current_row directly to row. Used to skip the
// natural N-row gap between preparation and resolution without exercising
// every intervening plan.
func (h *planLifecycle) jumpToRow(row int16) {
	h.t.Helper()
	require.NoError(h.t, h.q.SetCurrentRow(context.Background(), dbgen.SetCurrentRowParams{
		ID: h.tg.Game.ID, CurrentRow: row,
	}))
	h.tg.Game.CurrentRow = row
}

// resolve drives POST /api/plans/{planId}/resolve from the focus player and
// returns the dice roll the handler created (or nil if the plan has no
// roll, e.g. War, Liaise, Festivity). Asserts 200.
func (h *planLifecycle) resolve(planID int64) *dbgen.DiceRoll {
	h.t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/resolve"
	code, body := h.post(h.preparerIdxFor(planID), path, nil)
	require.Equalf(h.t, http.StatusOK, code, "resolve failed: %v (row state %s)", body, h.rowState().Kind)
	if body["roll"] == nil {
		return nil
	}
	rollBlob, _ := json.Marshal(body["roll"])
	var roll dbgen.DiceRoll
	require.NoError(h.t, json.Unmarshal(rollBlob, &roll))
	return &roll
}

// resolveAndCast is resolve plus the pre-roll step for the plans that gate their
// roll behind one (Spread Propaganda, Spread Rumors, Make Demands' narration): it resolves, and when that
// parks the plan with no roll it casts (castPreRoll), returning the roll. Tests of
// the pre-roll step itself drive resolve and the cast route directly.
func (h *planLifecycle) resolveAndCast(planID int64) *dbgen.DiceRoll {
	h.t.Helper()
	if roll := h.resolve(planID); roll != nil {
		return roll
	}
	return h.castPreRoll(planID)
}

// castPreRoll drives a parked Spread Propaganda / Spread Rumors / Make Demands plan
// through its cast-roll (for a demand, narrate) route as the preparer with a stock narration and returns the roll. It
// returns nil for any other plan type, so it is safe to call on a plan that may or
// may not have a pre-roll.
func (h *planLifecycle) castPreRoll(planID int64) *dbgen.DiceRoll {
	h.t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(h.t, err)
	var route string
	var body map[string]any
	switch plan.PlanType {
	case model.PlanSpreadPropaganda:
		route = "sp-cast-roll"
		body = map[string]any{"narration": "A message for the whole realm, carried on every tongue."}
	case model.PlanSpreadRumors:
		route = "sr-cast-roll"
		body = map[string]any{"rumor": "The rumor, as stated.", "how": "Whispered in every tavern."}
	case model.PlanMakeDemands:
		// A demand paused for a re-aim, or closed because it had nothing to demand against, has no
		// narration to say (and no roll to return).
		rd := loadResolutionData(plan.ResolutionData)
		if !mdNarrationOpen(context.Background(), h.q, &plan, &rd) {
			return nil
		}
		route = "demand-narrate"
		body = map[string]any{"narration": "They have no right to hold the plan alone; I am taking it."}
	default:
		return nil
	}
	code, resp := h.post(h.preparerIdxFor(planID), "/api/plans/"+strconv.FormatInt(planID, 10)+"/"+route, body)
	require.Equalf(h.t, http.StatusOK, code, "%s failed: %v", route, resp)
	rollBlob, _ := json.Marshal(resp["roll"])
	var roll dbgen.DiceRoll
	require.NoError(h.t, json.Unmarshal(rollBlob, &roll))
	return &roll
}

// forceRoll sets the roll's outcome directly, bypassing actual dice
// resolution. result is the numeric tally to record; for tests that don't
// care it's fine to pass 0.
func (h *planLifecycle) forceRoll(rollID int64, outcome string, result int16) {
	h.t.Helper()
	ctx := context.Background()
	require.NoError(h.t, h.q.ResolveDiceRoll(ctx, dbgen.ResolveDiceRollParams{
		ID: rollID, Result: &result, Outcome: &outcome,
	}))
	// Mirror finalizeRoll: plans that auto-apply their outcome on roll resolution
	// (Propose Decree) do so here too, so tests exercise the real post-roll flow
	// instead of a path forceRoll alone would bypass.
	resolved, err := h.q.GetDiceRollByID(ctx, rollID)
	require.NoError(h.t, err)
	require.NoError(h.t, applyAutoChoiceOnRoll(ctx, h.q, h.manager, &resolved))
}

// requireAutoApplied asserts the plan's outcome applied itself when the dice
// landed (ForcedChoicer): the committed picks are exactly want, the durable marker
// is set, and a manual make-choice is refused as having nothing left to choose.
func (h *planLifecycle) requireAutoApplied(planID int64, result string, want ...string) {
	h.t.Helper()
	h.requireAutoAppliedAs(h.preparerIdxFor(planID), planID, result, want...)
}

// requireAutoAppliedAs is requireAutoApplied with the make-choice attempted by an
// explicit player — the perform_steps winner, when a demand holds the plan.
func (h *planLifecycle) requireAutoAppliedAs(playerIdx int, planID int64, result string, want ...string) {
	h.t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(h.t, err)
	rd := loadResolutionData(plan.ResolutionData)
	require.Truef(h.t, rd.ChoiceAutoApplied, "outcome should have applied itself")
	got := make([]string, 0, len(rd.MakeMarChoices))
	for _, c := range rd.MakeMarChoices {
		got = append(got, c.Option)
	}
	require.ElementsMatch(h.t, want, got, "committed picks")
	code, body := h.post(playerIdx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/make-choice",
		map[string]any{"result": result, "choices": want})
	require.Equalf(h.t, http.StatusConflict, code, "a second make-choice must be refused: %v", body)
}

// requireEnded asserts the plan finished by itself on its last step — no Complete
// click — without caring which way it went.
func (h *planLifecycle) requireEnded(planID int64) {
	h.t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(h.t, err)
	require.Equal(h.t, model.PlanResolved, plan.Status, "the plan should have resolved on its last step")
}

// requireResolved asserts the plan finished by itself — no Complete click — with
// the given result.
func (h *planLifecycle) requireResolved(planID int64, result string) {
	h.t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(h.t, err)
	require.Equal(h.t, model.PlanResolved, plan.Status, "the plan should have resolved on its last step")
	require.NotNil(h.t, plan.Result)
	require.Equal(h.t, result, *plan.Result)
}

// makeChoice drives POST /api/plans/{planId}/make-choice as the focus
// player with the given make/mar result and choice keys. Asserts 200.
func (h *planLifecycle) makeChoice(planID int64, result string, choices []string) {
	h.t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/make-choice"
	code, body := h.post(h.preparerIdxFor(planID), path, map[string]any{
		"result": result, "choices": choices,
	})
	require.Equalf(h.t, http.StatusOK, code, "make-choice failed: %v", body)
}

// makeChoiceAs is makeChoice as an explicit player — for the plans whose mar is
// driven by someone other than the preparer (Spread Rumors' target asset owner).
func (h *planLifecycle) makeChoiceAs(playerIdx int, planID int64, result string, choices []string) {
	h.t.Helper()
	code, body := h.post(playerIdx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/make-choice", map[string]any{
		"result": result, "choices": choices,
	})
	require.Equalf(h.t, http.StatusOK, code, "make-choice failed: %v", body)
}

// complete drives POST /api/plans/{planId}/complete from the focus player.
// Asserts 200.
func (h *planLifecycle) complete(planID int64) {
	h.t.Helper()
	path := "/api/plans/" + strconv.FormatInt(planID, 10) + "/complete"
	code, body := h.post(h.preparerIdxFor(planID), path, nil)
	require.Equalf(h.t, http.StatusOK, code, "complete failed: %v", body)
}

// preparerIdxFor returns the index into Players of the plan's preparer — the
// player who resolves it (resolve/make-choice/complete are preparer-gated).
func (h *planLifecycle) preparerIdxFor(planID int64) int {
	h.t.Helper()
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(h.t, err)
	for i, p := range h.tg.Players {
		if p.ID == plan.PreparerID {
			return i
		}
	}
	h.t.Fatalf("preparer id %d not in test players", plan.PreparerID)
	return -1
}

// focusPlayerIdx returns the index into Players of the current focus
// player. Used for focus-player actions (scene-setting, prepare).
func (h *planLifecycle) focusPlayerIdx() int {
	h.t.Helper()
	g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	require.NotNil(h.t, g.FocusPlayerID, "no focus player set")
	for i, p := range h.tg.Players {
		if p.ID == *g.FocusPlayerID {
			return i
		}
	}
	h.t.Fatalf("focus player id %d not in test players", *g.FocusPlayerID)
	return -1
}

// setFocus reassigns the focus player. Useful for tests where the prepare
// flow handed focus to the next seat but the test wants to drive resolution
// from the original preparer.
func (h *planLifecycle) setFocus(playerIdx int) {
	h.t.Helper()
	id := h.tg.Players[playerIdx].ID
	require.NoError(h.t, h.q.SetFocusPlayer(context.Background(), dbgen.SetFocusPlayerParams{
		ID: h.tg.Game.ID, FocusPlayerID: &id,
	}))
}

// postMessage drives POST /api/tables/{id}/posts as players[playerIdx].
// speakingAsAssetID may be 0 for table-talk (speaking as oneself). Unlike
// prepare/resolve/etc., callers of postMessage often expect a rejection (a
// non-participant speaking as a character they don't control), so it
// returns the raw status/body rather than asserting success itself.
func (h *planLifecycle) postMessage(playerIdx int, body string, speakingAsAssetID int64) (int, map[string]any) {
	h.t.Helper()
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/posts"
	return h.post(playerIdx, path, map[string]any{
		"body": body, "speaking_as_asset_id": speakingAsAssetID,
	})
}

// activeScene fetches GET /api/tables/{id}/scenes/active as players[viewerIdx]
// (any player may read it) and returns the decoded scene (nil if none) plus
// its peer rows.
func (h *planLifecycle) activeScene(viewerIdx int) (*dbgen.Scene, []scenePeerView) {
	h.t.Helper()
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/scenes/active"
	code, body := h.get(viewerIdx, path)
	require.Equalf(h.t, http.StatusOK, code, "get active scene: %v", body)
	if body["scene"] == nil {
		return nil, nil
	}
	sceneBlob, err := json.Marshal(body["scene"])
	require.NoError(h.t, err)
	var scene dbgen.Scene
	require.NoError(h.t, json.Unmarshal(sceneBlob, &scene))
	peersBlob, err := json.Marshal(body["peers"])
	require.NoError(h.t, err)
	var peers []scenePeerView
	require.NoError(h.t, json.Unmarshal(peersBlob, &peers))
	return &scene, peers
}

// mainCharacterID returns players[idx]'s current main-character asset id.
func (h *planLifecycle) mainCharacterID(idx int) int64 {
	h.t.Helper()
	mc, err := h.q.GetMainCharacterByOwner(context.Background(), dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[idx].ID,
	})
	require.NoError(h.t, err)
	return mc.ID
}

// assetID is a convenience helper for tests that need a target asset on
// a peer. Creates the peer owned by players[ownerIdx] and returns its ID.
func (h *planLifecycle) seedPeer(ownerIdx int, name string) int64 {
	h.t.Helper()
	a, err := h.q.CreateAsset(context.Background(), dbgen.CreateAssetParams{
		GameID:    h.tg.Game.ID,
		OwnerID:   h.tg.Players[ownerIdx].ID,
		CreatorID: h.tg.Players[ownerIdx].ID,
		AssetType: model.AssetPeer,
		Name:      name,
	})
	require.NoError(h.t, err)
	return a.ID
}

// seedSecret writes a secret on assetID authored by players[authorIdx]. Only
// the author can see it until someone takes or breaks the asset (which grants
// the new owner / breaker visibility) — used to assert that transfers carry
// secret visibility with them.
func (h *planLifecycle) seedSecret(assetID int64, authorIdx int, text string) int64 {
	h.t.Helper()
	s, err := h.q.CreateSecret(context.Background(), dbgen.CreateSecretParams{
		AssetID:  assetID,
		AuthorID: h.tg.Players[authorIdx].ID,
		Text:     text,
	})
	require.NoError(h.t, err)
	return s.ID
}

// assertSecretVisible asserts that players[viewerIdx] can read the secret on
// assetID identified by secretID.
func (h *planLifecycle) assertSecretVisible(msg string, assetID, secretID int64, viewerIdx int) {
	h.t.Helper()
	visible, err := h.q.ListVisibleSecrets(context.Background(), dbgen.ListVisibleSecretsParams{
		AssetID:  assetID,
		PlayerID: h.tg.Players[viewerIdx].ID,
	})
	require.NoError(h.t, err)
	for _, s := range visible {
		if s.ID == secretID {
			return
		}
	}
	h.t.Fatalf("%s: secret %d on asset %d not visible to player index %d", msg, secretID, assetID, viewerIdx)
}

// seedPeerWithMarginalia creates a peer owned by players[ownerIdx] carrying one
// marginalia at position 1, and returns (assetID, marginaliaID). The marginalia
// text is fixed ("a note") and unasserted; callers that need a marginalia
// target (Make War cost-of-battle, Clandestinely Liaise tear/rewrite) use the
// returned IDs.
func (h *planLifecycle) seedPeerWithMarginalia(ownerIdx int, name string) (assetID, margID int64) {
	h.t.Helper()
	assetID = h.seedPeer(ownerIdx, name)
	m, err := h.q.CreateMarginalia(context.Background(), dbgen.CreateMarginaliaParams{
		AssetID: assetID, Position: 1, Text: "a note",
	})
	require.NoError(h.t, err)
	return assetID, m.ID
}

// seedMadeDemand creates a resolved, *made* Make Demands plan (owned by
// players[demanderIdx]) targeting targetPlanID, persisting the given
// option→winner-player-ID map on demand_option_winners. It bypasses the demand
// draft entirely so target-plan tests can exercise the demand hooks
// (keep_assets routing, perform_steps gating, control_leverage) directly. Keys
// are game.DemandOption* constants. Returns the reloaded demand plan.
func (h *planLifecycle) seedMadeDemand(
	demanderIdx int,
	targetPlanID int64,
	winners game.DemandOptionWinners,
) dbgen.Plan {
	h.t.Helper()
	ctx := context.Background()
	demand := createPlanOnRow(h.t, h.q, &h.tg.Game, &h.tg.Players[demanderIdx],
		model.PlanMakeDemands, model.CategoryPower, 1)
	require.NoError(h.t, h.q.SetPlanTargetedPlan(ctx, dbgen.SetPlanTargetedPlanParams{
		ID: demand.ID, TargetedPlanID: &targetPlanID,
	}))
	raw, err := json.Marshal(winners)
	require.NoError(h.t, err)
	require.NoError(h.t, h.q.SetDemandOptionWinners(ctx, dbgen.SetDemandOptionWinnersParams{
		ID: demand.ID, DemandOptionWinners: raw,
	}))
	made := makeOutcome
	require.NoError(h.t, h.q.SetPlanResult(ctx, dbgen.SetPlanResultParams{
		ID: demand.ID, Result: &made,
	}))
	reloaded, err := h.q.GetPlanByID(ctx, demand.ID)
	require.NoError(h.t, err)
	return reloaded
}
