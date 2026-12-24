//go:build integration

package handler

// prepare_one_move_integration_test.go: preparing a plan is one move. The plan, its token,
// whatever its type stores, the held counter-demand it answers, the lines that tell the
// table of them and the focus marker commit together, under the game's lock, or none of
// them does. The focus pass's own line and the row advance follow the commit.

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// prepareKind is one kind of preparation: a fresh game at the point where its focus
// player may prepare, and the request.
type prepareKind struct {
	name  string
	setup func(t *testing.T) (h *planLifecycle, focus int, body PreparePlanRequest)
}

// freshPrepare is a three-player game whose focus player owes their step-5 action.
func freshPrepare(t *testing.T) (h *planLifecycle, focus, other int) {
	t.Helper()
	h = newPlanLifecycle(t, 3)
	focus = h.focusPlayerIdx()
	h.finishTurnScene(focus)
	return h, focus, (focus + 1) % 3
}

// secretRumorBody is a Spread Rumors preparation that keeps its rumor secret.
func secretRumorBody(h *planLifecycle, focus, other int) PreparePlanRequest {
	notes := "The bishop keeps two households."
	hiding := h.seedPeer(focus, "the archivist")
	subject := h.seedPeer(other, "the bishop")
	return PreparePlanRequest{
		PlanType: model.PlanSpreadRumors, TargetAssetID: &subject,
		SecretAssetID: &hiding, PreparationNotes: &notes,
	}
}

var prepareKinds = []prepareKind{
	{"a plain plan", func(t *testing.T) (*planLifecycle, int, PreparePlanRequest) {
		h, focus, _ := freshPrepare(t)
		return h, focus, mdPrepareBody()
	}},
	{"a secret rumor answering a held counter-demand",
		func(t *testing.T) (*planLifecycle, int, PreparePlanRequest) {
			h, focus, other := seedHeld(t)
			return h, focus, secretRumorBody(h, focus, other)
		}},
	{"a war", func(t *testing.T) (*planLifecycle, int, PreparePlanRequest) {
		h, focus, other := freshPrepare(t)
		notes := "the river tolls"
		return h, focus, PreparePlanRequest{
			PlanType: model.PlanMakeWar, EnemyPlayerIDs: []int64{h.tg.Players[other].ID}, PreparationNotes: &notes,
		}
	}},
	{"a liaison", func(t *testing.T) (*planLifecycle, int, PreparePlanRequest) {
		h, focus, other := freshPrepare(t)
		notes := "a meeting under the bridge"
		partner := h.tg.Players[other].ID
		mine, theirs := h.seedPeer(focus, "a confidant"), h.seedPeer(other, "their confidant")
		return h, focus, PreparePlanRequest{
			PlanType: model.PlanClandestinelyLiaise, TargetPlayerID: &partner,
			PreparerPeerID: &mine, PartnerPeerID: &theirs, PreparationNotes: &notes,
		}
	}},
	{"a duel", func(t *testing.T) (*planLifecycle, int, PreparePlanRequest) {
		h, focus, other := freshPrepare(t)
		notes := "the long gallery"
		return h, focus, PreparePlanRequest{
			PlanType: model.PlanProposeDuel, TargetPlayerID: &h.tg.Players[other].ID,
			DuelType: "wits", PreparationNotes: &notes,
		}
	}},
	{"a demand", func(t *testing.T) (*planLifecycle, int, PreparePlanRequest) {
		h, focus, other := freshPrepare(t)
		target := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[other],
			model.PlanSpreadRumors, model.CategoryEsteem, h.tg.Game.CurrentRow+3)
		notes := "the harbour keys"
		return h, focus, PreparePlanRequest{
			PlanType: model.PlanMakeDemands, TargetPlanID: &target.ID, PreparationNotes: &notes,
		}
	}},
}

// prepareHeldCases are preparing a plan in the held-route table
// (broadcast_after_commit_integration_test.go): forced to fail after its events were
// made, it sends none of them. The held counter-demand's order is pinned below instead:
// its savepoint is a second transaction, which the table's forced rollback cannot pass.
func prepareHeldCases() []heldRouteCase {
	kind := func(name string, body func(h *planLifecycle, focus, other int) PreparePlanRequest) heldRouteCase {
		return heldRouteCase{
			name: name, players: 3,
			setup: func(t *testing.T, h *planLifecycle) heldRoute {
				focus := h.focusPlayerIdx()
				h.finishTurnScene(focus)
				req := body(h, focus, (focus+1)%3)
				before := prepareBoard(t, h)
				return heldRoute{
					plan: true,
					idx:  focus, path: mdPreparePath(h), okCode: http.StatusCreated, body: req,
					unchanged: func(t *testing.T) { require.JSONEq(t, before, prepareBoard(t, h)) },
				}
			},
		}
	}
	return []heldRouteCase{
		kind("prepare-plan", func(*planLifecycle, int, int) PreparePlanRequest { return mdPrepareBody() }),
		kind("prepare-plan (a secret rumor)", secretRumorBody),
		kind("prepare-plan (a war)", func(h *planLifecycle, _, other int) PreparePlanRequest {
			notes := "the river tolls"
			return PreparePlanRequest{
				PlanType: model.PlanMakeWar, EnemyPlayerIDs: []int64{h.tg.Players[other].ID}, PreparationNotes: &notes,
			}
		}),
	}
}

// prepareBoard is everything a preparation can write, as one string.
func prepareBoard(t *testing.T, h *planLifecycle) string {
	t.Helper()
	var out string
	require.NoError(t, h.pool.QueryRow(context.Background(), `
		SELECT json_build_object(
		  'plans', (SELECT json_agg(to_jsonb(p) ORDER BY p.id) FROM plans p WHERE p.game_id = g.id),
		  'tokens', (SELECT count(*) FROM plan_tokens WHERE game_id = g.id),
		  'posts', (SELECT count(*) FROM scene_posts WHERE game_id = g.id),
		  'secrets', (SELECT count(*) FROM secrets s JOIN assets a ON a.id = s.asset_id WHERE a.game_id = g.id),
		  'wars', (SELECT count(*) FROM wars WHERE game_id = g.id),
		  'reveals', (SELECT count(*) FROM simultaneous_reveals WHERE game_id = g.id),
		  'held', (SELECT count(*) FROM pending_counter_demands WHERE game_id = g.id AND resolved_plan_id IS NULL),
		  'focus', g.focus_player_id,
		  'row', g.current_row)::text
		FROM games g WHERE g.id = $1`, h.tg.Game.ID).Scan(&out))
	return out
}

// A server that stops at any statement of the preparation's transaction leaves nothing
// behind and tells the table nothing, and the same request then lands.
func TestPrepareOneMove_AStopAtAnyStatementLeavesNothing(t *testing.T) {
	for _, kind := range prepareKinds {
		t.Run(kind.name, func(t *testing.T) {
			stopped := 0
			for k := range 100 {
				h, focus, body := kind.setup(t)
				before := prepareBoard(t, h)
				frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
				stop := newStopAt(h, anyStatement, true, false)
				stop.poison, stop.once = true, true
				stop.pass.Store(int32(k))
				stop.armed.Store(true)

				code, resp := postVia(t, h, stoppedRouter(h, stop), focus, mdPreparePath(h), body)

				if stop.hits.Load() == 0 {
					require.Equalf(t, http.StatusCreated, code, "nothing was stopped: %v", resp)
					require.Positive(t, stopped)
					return
				}
				stopped++
				// The one statement a preparation survives: one inside the held
				// counter-demand's savepoint, which undoes the counter alone.
				if code == http.StatusCreated {
					require.NotContainsf(t, resp, "counter_demand_plan_id", "statement %d", k)
					require.Lenf(t, openHeld(t, h, focus), 1, "statement %d was stopped and the move still landed", k)
					continue
				}
				require.Equalf(t, http.StatusInternalServerError, code, "statement %d: %v", k, resp)
				require.JSONEqf(t, before, prepareBoard(t, h), "statement %d", k)
				sent := slices.DeleteFunc(eventTypes(t, frames()), func(e string) bool {
					return e == model.EventPlanUpdated || e == model.EventRowStateChanged
				})
				require.Emptyf(t, sent, "statement %d: a preparation that failed announced itself", k)

				code, resp = h.post(focus, mdPreparePath(h), body)
				require.Equalf(t, http.StatusCreated, code, "the retry after statement %d: %v", k, resp)
			}
			t.Fatal("more statements than expected")
		})
	}
}

// A server that stops right after the commit has still told the log about every plan the
// move put on the record, and about the secret it stored.
func TestPrepareOneMove_AStopAfterTheCommitLeavesNoPlanUnlogged(t *testing.T) {
	for _, kind := range prepareKinds {
		t.Run(kind.name, func(t *testing.T) {
			h, focus, body := kind.setup(t)
			plansBefore := h.planCount()
			// A delay-vote declaration has no row yet, so its line is plan.declared; every other
			// plan's line is plan.prepared. Either one is the plan's line.
			lines := systemPosts(t, h, "plan.prepared") + systemPosts(t, h, "plan.declared")
			secrets := systemPosts(t, h, "secret.written")
			stop := newStopAt(h, anyWrite, false, true)
			stop.armed.Store(true)

			code, resp := postVia(t, h, stoppedRouter(h, stop), focus, mdPreparePath(h), body)

			require.Equalf(t, http.StatusCreated, code, "%v", resp)
			assert.Equal(t, h.planCount()-plansBefore,
				systemPosts(t, h, "plan.prepared")+systemPosts(t, h, "plan.declared")-lines,
				"a plan on the record with no line")
			if body.SecretAssetID != nil {
				assert.Equal(t, secrets+1, systemPosts(t, h, "secret.written"), "a secret with no line")
			}
		})
	}
}

// Only "no rows" means none: a plan's row that cannot be read back fails the preparation
// rather than announcing the plan as it was before the step that wrote it.
func TestPrepareOneMove_APlanThatCannotBeReadBackPreparesNothing(t *testing.T) {
	for _, kind := range prepareKinds {
		t.Run(kind.name, func(t *testing.T) {
			for k := range 20 {
				h, focus, body := kind.setup(t)
				before := prepareBoard(t, h)
				stop := newStopAt(h, "GetPlanByID", true, false)
				stop.once = true
				stop.pass.Store(int32(k))
				stop.armed.Store(true)

				code, resp := postVia(t, h, stoppedRouter(h, stop), focus, mdPreparePath(h), body)

				if stop.hits.Load() == 0 {
					return
				}
				if code != http.StatusCreated {
					require.JSONEqf(t, before, prepareBoard(t, h), "read %d", k)
					continue
				}
				// A read it survives (a log line's wording, the held counter) must
				// still answer with the plan as stored.
				raw, err := json.Marshal(resp["plan"])
				require.NoError(t, err)
				var answered dbgen.Plan
				require.NoError(t, json.Unmarshal(raw, &answered))
				stored := mustGetPlan(t, h, answered.ID)
				assert.Equalf(t, loadResolutionData(stored.ResolutionData), loadResolutionData(answered.ResolutionData),
					"read %d: the answer carries a plan that is not the one stored", k)
				assert.Equalf(t, stored.TargetedPlanID, answered.TargetedPlanID, "read %d", k)
				assert.Equalf(t, stored.RowOrder, answered.RowOrder, "read %d", k)
			}
			t.Fatal("more reads than expected")
		})
	}
}

// The new plan's place on its row is counted under the lock, and a count that fails
// prepares nothing: it used to count as none, and put a second plan first on the row.
func TestPrepareOneMove_AFailedRowCountPreparesNothing(t *testing.T) {
	h, focus, other := freshPrepare(t)
	// A plan already on the row this one lands on, found by looking where one lands.
	code, resp := h.post(focus, mdPreparePath(h), mdPrepareBody())
	require.Equalf(t, http.StatusCreated, code, "%v", resp)
	first := preparedPlans(t, h)[0]
	h.setFocus(other)
	h.finishTurnScene(other)
	row := *first.RowNumber - first.PreparedAtRow + h.currentRow()
	require.NoError(t, h.q.SetPlanRowAndOrder(context.Background(),
		dbgen.SetPlanRowAndOrderParams{ID: first.ID, RowNumber: &row, RowOrder: 0}))
	notes := "what the ferryman saw"
	body := PreparePlanRequest{PlanType: model.PlanSeekAnswers, PreparationNotes: &notes}
	if row2 := peekPreparedRow(t, h, body.PlanType); row2 != row {
		require.NoError(t, h.q.SetPlanRowAndOrder(context.Background(),
			dbgen.SetPlanRowAndOrderParams{ID: first.ID, RowNumber: &row2, RowOrder: 0}))
	}
	before := prepareBoard(t, h)
	stop := newStopAt(h, "CountPlansOnRow", true, true)
	stop.poison = true
	stop.armed.Store(true)

	code, resp = postVia(t, h, stoppedRouter(h, stop), other, mdPreparePath(h), body)

	require.Positive(t, stop.hits.Load())
	require.Equalf(t, http.StatusInternalServerError, code, "%v", resp)
	require.JSONEq(t, before, prepareBoard(t, h))

	code, resp = h.post(other, mdPreparePath(h), body)
	require.Equalf(t, http.StatusCreated, code, "%v", resp)
	raw, err := json.Marshal(resp["plan"])
	require.NoError(t, err)
	var second dbgen.Plan
	require.NoError(t, json.Unmarshal(raw, &second))
	assert.Equal(t, mustGetPlan(t, h, first.ID).RowNumber, second.RowNumber, "the two share a row")
	assert.Equal(t, int16(1), second.RowOrder)
}

// peekPreparedRow is the row a plan of planType prepared now would land on.
func peekPreparedRow(t *testing.T, h *planLifecycle, planType model.PlanType) int16 {
	t.Helper()
	handler, ok := GetHandler(planType)
	require.True(t, ok)
	return h.currentRow() + handler.Metadata().Delay
}

// The lines and events of a preparation that answers a held counter-demand, in the order
// the table has always heard them. The ordinary kinds are in the held-route table
// (broadcast_after_commit_integration_test.go).
func TestPrepareOneMove_AHeldCounterIsHeardInTheSameOrder(t *testing.T) {
	h, focus, other := seedHeld(t)
	body := secretRumorBody(h, focus, other)
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])
	mark := len(logBodiesInOrder(t, h))

	code, resp := h.post(focus, mdPreparePath(h), body)

	require.Equalf(t, http.StatusCreated, code, "%v", resp)
	post := model.EventScenePostCreated
	assert.Equal(t, []string{
		model.EventPlanPrepared, post, model.EventSecretCreated, post,
		model.EventPlanPrepared, demandEventPrepared, post, demandEventCounterPlaced,
		model.EventFocusChanged, post, model.EventRowAdvanced, post, model.EventRowStateChanged,
		model.EventPlanUpdated,
	}, eventTypes(t, frames()))
	lines := logBodiesInOrder(t, h)[mark:]
	require.Len(t, lines, 5, "%q", lines)
	for i, words := range []string{
		"prepared Spread Rumors", "wrote a secret on", "prepared Make Demands", "passes the focus", "Row 2 begins",
	} {
		assert.Contains(t, lines[i], words)
	}
}
