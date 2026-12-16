//go:build integration

// Make Introductions' two moves of its own, naming the peers (which casts the dice) and a
// peer's arrival, are each one move: checked on the locked plan and saved with their effects
// and the plan's close, or not at all.

package handler

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

func miPath(planID int64, route string) string {
	return "/api/plans/" + strconv.FormatInt(planID, 10) + "/" + route
}

// miAtNaming is a Make Introductions plan resolving, waiting for its peers' names.
func miAtNaming(t *testing.T, h *planLifecycle, peerCount int) (dbgen.Plan, int) {
	t.Helper()
	prep := h.focusPlayerIdx()
	notes := "introductions"
	plan := h.prepare(PreparePlanRequest{
		PlanType: model.PlanMakeIntroductions, PeerCount: int16(peerCount), PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID))
	return plan, prep
}

// miAtArrivals is a made Make Introductions plan owing every arrival.
func miAtArrivals(t *testing.T, h *planLifecycle, peerCount int) (dbgen.Plan, int, []game.DraftPeer) {
	t.Helper()
	plan, prep := miAtNaming(t, h, peerCount)
	names := []string{"Lady Vane", "Brother Osric", "Old Wenna"}[:peerCount]
	code, body := h.post(prep, miPath(plan.ID, "finalize-peers"), miNames(names...))
	require.Equalf(t, http.StatusCreated, code, "finalize-peers: %v", body)
	roll, _ := body["roll"].(map[string]any)
	h.forceRoll(int64(roll["id"].(float64)), "make", 0)
	h.requireAutoApplied(plan.ID, "make", "peers_arrive")
	return plan, prep, miDraftsOf(t, h, plan.ID)
}

// miDelayedPlan marrs a one-peer introduction into "delayed" and brings the record to the
// row the traveller arrives on, with their own plan resolving. Returns it and the player
// who prepared the introduction.
func miDelayedPlan(t *testing.T, h *planLifecycle) (dbgen.Plan, int) {
	t.Helper()
	planID, prep, drafts := miToMar(t, h, 1)
	code, body := h.post(prep, miPath(planID, "introductions-mar"),
		map[string]any{"draft_id": drafts[0].ID, "outcome": "delayed"})
	require.Equalf(t, http.StatusOK, code, "delayed: %v", body)
	ids := h.resolutionData(planID).MakeIntroductions.DelayedPeerPlanIDs
	require.Len(t, ids, 1)
	delayed := mustGetPlan(t, h, ids[0])
	h.jumpToRow(*delayed.RowNumber)
	require.Nil(t, h.resolve(delayed.ID), "nothing is rolled for a traveller")
	return mustGetPlan(t, h, delayed.ID), prep
}

func arrivalBody(d game.DraftPeer) map[string]any {
	return map[string]any{"draft_id": d.ID, "name": d.Name, "marginalia": "keeps the harbour ledgers"}
}

// ── naming ───────────────────────────────────────────────────────────────────

func TestIntroductionsNaming_EveryPeerIsNamedAtOnce(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep := miAtNaming(t, h, 2)
	path := miPath(plan.ID, "finalize-peers")

	for name, body := range map[string]any{
		"no body":           nil,
		"the old body":      map[string]any{},
		"too few":           miNames("Lady Vane"),
		"too many":          miNames("Lady Vane", "Brother Osric", "Old Wenna"),
		"a blank name":      miNames("Lady Vane", "   "),
		"an over-long name": miNames("Lady Vane", strings.Repeat("a", maxAssetNameLen+1)),
	} {
		code, resp := h.post(prep, path, body)
		assert.Equalf(t, http.StatusBadRequest, code, "%s: %v", name, resp)
	}
	assert.Zero(t, h.rollCount(plan.ID), "a refused naming casts no dice")
	assert.Empty(t, miDraftsOf(t, h, plan.ID), "and records nobody")

	code, resp := h.post(prep, path, miNames("  The Twin ", "The Twin"))
	require.Equalf(t, http.StatusCreated, code, "two peers may share a name: %v", resp)
	drafts := miDraftsOf(t, h, plan.ID)
	require.Len(t, drafts, 2)
	assert.Equal(t, "The Twin", drafts[0].Name, "trimmed")
	assert.NotEqual(t, drafts[0].ID, drafts[1].ID)
	assert.Equal(t, 1, h.rollCount(plan.ID))

	code, resp = h.post(prep, path, miNames("Someone", "Else"))
	assert.Equalf(t, http.StatusConflict, code, "the names are fixed once the dice are cast: %v", resp)
	assert.Equal(t, drafts, miDraftsOf(t, h, plan.ID))
}

// A game parked on the old server can hold names that were recorded one by one before the
// dice. The list sent replaces them.
func TestIntroductionsNaming_NamesAlreadyRecordedAreReplaced(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep := miAtNaming(t, h, 2)
	rd := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData)
	rd.EnsureMakeIntroductions().Drafts = []game.DraftPeer{{ID: game.NewDraftPeerID(), Name: "Recorded Before"}}
	require.NoError(t, saveResolutionData(context.Background(), h.q, plan.ID, rd))

	code, resp := h.post(prep, miPath(plan.ID, "finalize-peers"), miNames("Lady Vane", "Brother Osric"))
	require.Equalf(t, http.StatusCreated, code, "%v", resp)

	drafts := miDraftsOf(t, h, plan.ID)
	require.Len(t, drafts, 2)
	assert.Equal(t, []string{"Lady Vane", "Brother Osric"}, []string{drafts[0].Name, drafts[1].Name})
}

// Two tabs send their names at once: one is taken whole, with one roll, and the other refused.
func TestIntroductionsNaming_TwoAtOnceTakeOne(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		plan, prep := miAtNaming(t, h, 2)
		path := miPath(plan.ID, "finalize-peers")
		call := func(a, b string) func() (int, map[string]any) {
			return func() (int, map[string]any) { return postConcurrently(h, prep, path, miNames(a, b)) }
		}

		res := fireTogether(call("A one", "A two"), call("B one", "B two"))

		codes := []int{res[0].code, res[1].code}
		slices.Sort(codes)
		require.Equalf(t, []int{http.StatusCreated, http.StatusConflict}, codes, "round %d: %v", round, res)
		drafts := miDraftsOf(t, h, plan.ID)
		require.Lenf(t, drafts, 2, "round %d", round)
		assert.Equalf(t, drafts[0].Name[:1], drafts[1].Name[:1], "round %d: both names from one tab", round)
		assert.Equalf(t, 1, h.rollCount(plan.ID), "round %d", round)
	}
}

// ── arrivals ─────────────────────────────────────────────────────────────────

// One peer sent twice at once joins the retinue once.
func TestIntroductionsArrival_TheSamePeerTwiceAtOnceArrivesOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		plan, prep, drafts := miAtArrivals(t, h, 2)
		call := func() (int, map[string]any) {
			return postConcurrently(h, prep, miPath(plan.ID, "introductions-arrival"), arrivalBody(drafts[0]))
		}

		res := fireTogether(call, call)

		codes := []int{res[0].code, res[1].code}
		slices.Sort(codes)
		require.Equalf(t, []int{http.StatusCreated, http.StatusConflict}, codes, "round %d: %v", round, res)
		assert.Equalf(t, 1, h.count(`SELECT count(*) FROM assets WHERE game_id = $1 AND name = $2`,
			h.tg.Game.ID, drafts[0].Name), "round %d: one peer", round)
		assert.Lenf(t, h.resolutionData(plan.ID).MakeIntroductions.Arrivals, 1, "round %d", round)
	}
}

// Two peers arriving at once are both recorded, and the plan ends once.
func TestIntroductionsArrival_TwoPeersAtOnceAreBothRecorded(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		plan, prep, drafts := miAtArrivals(t, h, 2)
		call := func(d game.DraftPeer) func() (int, map[string]any) {
			return func() (int, map[string]any) {
				return postConcurrently(h, prep, miPath(plan.ID, "introductions-arrival"), arrivalBody(d))
			}
		}

		res := fireTogether(call(drafts[0]), call(drafts[1]))

		require.Equalf(t, http.StatusCreated, res[0].code, "round %d: %v", round, res[0].body)
		require.Equalf(t, http.StatusCreated, res[1].code, "round %d: %v", round, res[1].body)
		assert.Lenf(t, h.resolutionData(plan.ID).MakeIntroductions.Arrivals, 2, "round %d", round)
		assert.Equalf(t, model.PlanResolved, mustGetPlan(t, h, plan.ID).Status, "round %d", round)
		assert.Equalf(t, 1, systemPosts(t, h, "plan.resolved.make"), "round %d", round)
	}
}

// ── stopped anywhere ─────────────────────────────────────────────────────────

type miMove struct {
	name string
	// setup brings a fresh game to the move and returns the request.
	setup func(t *testing.T, h *planLifecycle) (idx int, planID int64, path string, body any)
}

func miMoves() []miMove {
	arrival := func(peers int) func(*testing.T, *planLifecycle) (int, int64, string, any) {
		return func(t *testing.T, h *planLifecycle) (int, int64, string, any) {
			plan, prep, drafts := miAtArrivals(t, h, peers)
			return prep, plan.ID, miPath(plan.ID, "introductions-arrival"), arrivalBody(drafts[0])
		}
	}
	return []miMove{
		{name: "naming", setup: func(t *testing.T, h *planLifecycle) (int, int64, string, any) {
			plan, prep := miAtNaming(t, h, 2)
			return prep, plan.ID, miPath(plan.ID, "finalize-peers"), miNames("Lady Vane", "Brother Osric")
		}},
		{name: "arrival", setup: arrival(2)},
		{name: "last arrival", setup: arrival(1)},
		{name: "delayed arrival", setup: func(t *testing.T, h *planLifecycle) (int, int64, string, any) {
			plan, prep := miDelayedPlan(t, h)
			d := h.resolutionData(plan.ID).MakeIntroductions.DelayedDraft
			require.NotNil(t, d)
			return prep, plan.ID, miPath(plan.ID, "introductions-arrival"), arrivalBody(*d)
		}},
	}
}

// miKept is what a move of this plan leaves, in numbers that don't depend on the game's ids.
func miKept(t *testing.T, h *planLifecycle, planID int64) string {
	t.Helper()
	plan := mustGetPlan(t, h, planID)
	rd := loadResolutionData(plan.ResolutionData)
	require.NotNil(t, rd.MakeIntroductions)
	result := ""
	if plan.Result != nil {
		result = *plan.Result
	}
	count := func(sql string) int { return h.count(sql, h.tg.Game.ID) }
	return fmt.Sprint(
		plan.Status,
		result,
		" drafts=",
		len(rd.MakeIntroductions.Drafts),
		" arrivals=",
		len(rd.MakeIntroductions.Arrivals),
		" rolls=",
		h.rollCount(planID),
		" assets=",
		count(`SELECT count(*) FROM assets WHERE game_id = $1`),
		" marginalia=",
		count(`SELECT count(*) FROM marginalia m JOIN assets a ON a.id = m.asset_id WHERE a.game_id = $1`),
		" posts=",
		count(`SELECT count(*) FROM scene_posts WHERE game_id = $1`),
	)
}

// miStatements plays a move and returns what it left and the queries it ran.
func miStatements(t *testing.T, move miMove) (string, []string) {
	t.Helper()
	h := newPlanLifecycle(t, 3)
	idx, planID, path, body := move.setup(t, h)
	rec := &recordingDB{pool: h.pool}
	router := chi.NewRouter()
	Mount(router, RouteConfig{Store: &db.Store{Pool: h.pool, Q: dbgen.New(rec)}, Manager: h.manager})
	code, resp := postVia(t, h, router, idx, path, body)
	require.Equalf(t, http.StatusCreated, code, "%v", resp)
	require.NotEmpty(t, rec.seen)
	return miKept(t, h, planID), rec.seen
}

// A move stopped at any statement it runs, each time the statement comes round, keeps all of
// itself or nothing; and when nothing, the same request works.
func TestIntroductions_AStopKeepsAllOrNothing(t *testing.T) {
	for _, move := range miMoves() {
		t.Run(move.name, func(t *testing.T) {
			whole, queries := miStatements(t, move)
			for _, query := range queries {
				for nth := int32(0); ; nth++ {
					h := newPlanLifecycle(t, 3)
					idx, planID, path, body := move.setup(t, h)
					before := boardOf(t, h)
					s := newStopAt(h, query, true, true)
					s.poison = true
					s.pass.Store(nth)
					s.armed.Store(true)

					code, resp := postVia(t, h, stoppedRouter(h, s), idx, path, body)

					if s.hits.Load() == 0 {
						require.Positivef(t, nth, "the move never ran %s", query)
						break
					}
					at := fmt.Sprintf("stopped at %s #%d (%d %v)", query, nth+1, code, resp)
					if boardOf(t, h) != before {
						require.Equalf(t, whole, miKept(t, h, planID), "%s: half a move was kept", at)
						continue
					}
					require.GreaterOrEqualf(t, code, http.StatusBadRequest, "%s: answered as done", at)
					code, resp = h.post(idx, path, body)
					require.Equalf(t, http.StatusCreated, code, "%s, then the same request: %v", at, resp)
					require.Equalf(t, whole, miKept(t, h, planID), "%s, then the same request", at)
				}
			}
		})
	}
}

// ── delayed arrivals ─────────────────────────────────────────────────────────

// A Make Demands against the traveller's own plan can hand one player the steps and another
// the peer: the first describes them and the second receives them.
func TestIntroductionsArrival_ADelayedPeerWithAStandInAndAKeeper(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep := miDelayedPlan(t, h)
	standIn, keeper := (prep+1)%3, (prep+2)%3
	h.seedMadeDemand(standIn, plan.ID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[standIn].ID,
		game.DemandOptionKeepAssets:   h.tg.Players[keeper].ID,
	})
	draft := *h.resolutionData(plan.ID).MakeIntroductions.DelayedDraft
	path := miPath(plan.ID, "introductions-arrival")

	for _, idx := range []int{prep, keeper} {
		code, resp := h.post(idx, path, arrivalBody(draft))
		require.Equalf(t, http.StatusForbidden, code, "%v", resp)
	}
	code, resp := h.post(standIn, path, arrivalBody(draft))
	require.Equalf(t, http.StatusCreated, code, "%v", resp)

	peer := miAssetNamed(t, h, draft.Name)
	require.NotNil(t, peer)
	assert.Equal(t, h.tg.Players[keeper].ID, peer.OwnerID)
	assert.Equal(t, model.PlanResolved, mustGetPlan(t, h, plan.ID).Status)
	assert.Equal(t, 1, systemPosts(t, h, "plan.resolved.make"))
	assert.Equal(t, 1, h.count(`SELECT count(*) FROM scene_posts a JOIN scene_posts r ON r.id > a.id
		WHERE a.game_id = $1 AND a.body LIKE '%finally arrived at court%'
			AND r.game_id = $1 AND r.system_code = 'plan.resolved.make'`, h.tg.Game.ID),
		"they arrive, then the plan is said to have resolved")
}

// A traveller's plan closing with the arrival lets the next plan on its row start.
func TestIntroductionsArrival_ADelayedArrivalLetsTheRowGoOn(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep := miDelayedPlan(t, h)
	next := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[prep],
		model.PlanMakeIntroductions, model.CategoryKnowledge, *plan.RowNumber)
	_, body := h.post(prep, miPath(next.ID, "resolve"), nil)
	require.Equalf(t, model.PlanPending, mustGetPlan(t, h, next.ID).Status, "one plan at a time: %v", body)

	draft := *h.resolutionData(plan.ID).MakeIntroductions.DelayedDraft
	code, resp := h.post(prep, miPath(plan.ID, "introductions-arrival"), arrivalBody(draft))
	require.Equalf(t, http.StatusCreated, code, "%v", resp)

	// The resolved plan's own scene comes first, then the turn passes, then the row's next plan.
	table := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10)
	focus := h.focusPlayerIdx()
	for _, step := range []struct {
		path string
		body any
	}{
		{"/scenes", map[string]any{
			"situation": "The road ends.", "location_custom": "The gate",
			"time_elapsed": "moments", "present_peer_ids": []int64{},
		}},
		{"/end-scene", map[string]any{"record_line": "They are welcomed."}},
		{"/pass-focus", nil},
	} {
		code, resp = h.post(focus, table+step.path, step.body)
		require.Lessf(t, code, http.StatusBadRequest, "%s: %v", step.path, resp)
	}
	if mustGetPlan(t, h, next.ID).Status == model.PlanPending {
		code, resp = h.post(prep, miPath(next.ID, "resolve"), nil)
		require.Lessf(t, code, http.StatusBadRequest, "the next plan on the row: %v", resp)
	}
	assert.Equal(t, model.PlanResolving, mustGetPlan(t, h, next.ID).Status)
}

// A traveller's plan names nobody.
func TestIntroductionsNaming_ADelayedPlanNamesNobody(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prep := miDelayedPlan(t, h)
	code, resp := h.post(prep, miPath(plan.ID, "finalize-peers"), miNames("A second traveller"))
	require.Equalf(t, http.StatusConflict, code, "%v", resp)
	assert.Zero(t, h.rollCount(plan.ID))
}
