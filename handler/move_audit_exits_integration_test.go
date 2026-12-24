//go:build integration

package handler

// move_audit_exits_integration_test.go — the other half of the audit's gated moves: what
// their gates rest on cannot outlive its phase.
//
// A game's phase changes in four steps. Lobby → Prologue and Prologue → Main Event need no
// case: nothing a gate rests on can exist yet, because every move that makes one is refused
// before the Main Event (the audit's table) and a fresh game has none. The other two are
// tried here: the Main Event's end, with each thing left standing in turn, and the
// Shake-Up's, by playing one to its last commit.
// TestMoveAudit_EveryPhaseSetterIsListed fails when another function sets the phase,
// starts the Shake-Up or advances the row, though not for a new query that sets the phase
// under another name, a wrapper not named in phaseChanges, or a use held in a
// package-level variable.

import (
	"context"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// Each plan here is settled by cancelling it: a resolved one on the row would owe its
// follow-up scene before anyone could pass.
//
// mainEventBlockers puts each thing into a game on row 13, and returns how it is settled.
// An unpaid cost of battle has no count of its own: a war may outlive the Main Event, and
// what it must not do is leave a cost unpaid on the way out.
var mainEventBlockers = map[leftover]func(t *testing.T, h *planLifecycle) (settle func()){
	leftResolvingPlan: func(t *testing.T, h *planLifecycle) func() {
		p := auditPlan(t, h, model.PlanMakeIntroductions, model.PlanResolving)
		return func() { setAuditPlanStatus(t, h, p.ID, model.PlanCancelled) }
	},
	leftPendingPlan: func(t *testing.T, h *planLifecycle) func() {
		p := auditPlan(t, h, model.PlanMakeIntroductions, model.PlanPending)
		return func() { setAuditPlanStatus(t, h, p.ID, model.PlanCancelled) }
	},
	leftOpenRoll: func(t *testing.T, h *planLifecycle) func() {
		roll, err := h.q.CreateDiceRoll(context.Background(), dbgen.CreateDiceRollParams{
			GameID: h.tg.Game.ID, RowNumber: &h.tg.Game.CurrentRow, ActorID: h.tg.Players[0].ID,
			Difficulty: 3, Stage: stageLeverage,
		})
		require.NoError(t, err)
		return func() { h.forceRoll(roll.ID, makeOutcome, 6) }
	},
	// A war or a liaison waiting on its delay dice: pending, and on no row yet.
	leftOpenReveal: func(t *testing.T, h *planLifecycle) func() {
		p := auditPlan(t, h, model.PlanClandestinelyLiaise, model.PlanPending)
		reveal, err := h.q.CreateSimultaneousReveal(context.Background(), dbgen.CreateSimultaneousRevealParams{
			GameID: h.tg.Game.ID, PlanID: &p.ID, RevealType: revealTypeLiaiseDelay,
		})
		require.NoError(t, err)
		auditExec(t, h, `UPDATE plans SET row_number = NULL WHERE id = $1`, p.ID)
		return func() {
			auditExec(t, h, `UPDATE simultaneous_reveals SET is_complete = true WHERE id = $1`, reveal.ID)
			setAuditPlanStatus(t, h, p.ID, model.PlanCancelled)
		}
	},
	leftOpenScene: func(t *testing.T, h *planLifecycle) func() {
		scene := startTurnScene(t, h.q, &h.tg.Game, &h.tg.Players[h.focusPlayerIdx()])
		return func() { require.NoError(t, h.q.EndScene(context.Background(), scene.ID)) }
	},
	leftOpenVote: func(t *testing.T, h *planLifecycle) func() {
		vote := func(open bool) {
			require.NoError(t, h.q.SetEndingVoteOpen(context.Background(), dbgen.SetEndingVoteOpenParams{
				ID: h.tg.Game.ID, EndingVoteOpen: open,
			}))
		}
		vote(true)
		return func() { vote(false) }
	},
	leftWarCost: func(t *testing.T, h *planLifecycle) func() {
		return func() { auditExec(t, h, `DELETE FROM wars WHERE game_id = $1`, h.tg.Game.ID) }
	},
	leftSurrenderClaim: func(t *testing.T, h *planLifecycle) func() {
		return func() {
			auditExec(t, h, `UPDATE war_surrender_claims SET fulfilled_at = now()
				WHERE war_id IN (SELECT id FROM wars WHERE game_id = $1)`, h.tg.Game.ID)
		}
	},
	leftNewcomer: func(t *testing.T, h *planLifecycle) func() {
		p := auditPlan(t, h, model.PlanMakeIntroductions, model.PlanCancelled)
		arrival, err := h.q.CreateLateArrival(context.Background(), dbgen.CreateLateArrivalParams{
			GameID: h.tg.Game.ID, OriginPlanID: p.ID, PlayerID: h.tg.Players[0].ID,
			RowNumber: h.tg.Game.CurrentRow, Name: "A traveller",
		})
		require.NoError(t, err)
		return func() { auditExec(t, h, `DELETE FROM late_arrivals WHERE id = $1`, arrival.ID) }
	},
}

// onRowThirteen is a game on the last row with the focus player's scene over, and for the
// two war cases a war that has reached its first cost of battle.
func onRowThirteen(t *testing.T, kind leftover) *planLifecycle {
	t.Helper()
	h := newPlanLifecycle(t, 3)
	switch kind {
	case leftWarCost, leftSurrenderClaim:
		planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
		h.jumpToRow(warRow + 1)
		if kind == leftSurrenderClaim {
			_, marg := h.seedPeerWithMarginalia(prepIdx, "Frontline asset")
			code, body := h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
				"opponent_id": h.tg.Players[enemyIdx].ID, "choice": "break_asset",
				"marginalia_id": marg, "surrender": true,
			})
			require.Equalf(t, http.StatusOK, code, "surrender: %v", body)
		}
	}
	h.jumpToRow(publicRecordRowCount)
	if kind != leftOpenScene {
		// Written directly, as finishTurnScene does, and whatever the row is waiting on:
		// a cost of battle is due as soon as the row is.
		scene := startTurnScene(t, h.q, &h.tg.Game, &h.tg.Players[h.focusPlayerIdx()])
		require.NoError(t, h.q.EndScene(context.Background(), scene.ID))
	}
	return h
}

func (h *planLifecycle) phase(t *testing.T) model.GamePhase {
	t.Helper()
	g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	return g.Phase
}

func TestMoveAudit_EveryGateHasAnExitCase(t *testing.T) {
	require.NotEmpty(t, mainEventBlockers)
	for _, m := range auditedMoves() {
		if m.leans == "" {
			continue
		}
		// A spend is made only in the Shake-Up, so the Main Event can't end with one.
		if m.leans != leftOpenSpend {
			assert.Containsf(t, mainEventBlockers, m.leans,
				"%s leans on %s, and nothing shows the Main Event ends without one "+
					"(move_audit_exits_integration_test.go)", m.name(), m.leans)
		}
		assert.Containsf(t, leftoverCounts, m.leans,
			"%s leans on %s, which the Shake-Up's end doesn't count", m.name(), m.leans)
	}
}

// turnEnds are the ways a turn ends and takes the row with it. A player's turn ends when
// they refresh: the pass that follows is the server's own, and preparing a plan ends the
// turn through that same pass, so only the refresh is tried. /pass-focus, the manual
// recovery, has checks of its own.
var turnEnds = map[string]func(*testing.T, *planLifecycle) (int, map[string]any){
	"pass": func(_ *testing.T, h *planLifecycle) (int, map[string]any) {
		return h.post(h.focusPlayerIdx(), gameRoute(h, "pass-focus"), nil)
	},
	"refresh": func(_ *testing.T, h *planLifecycle) (int, map[string]any) {
		return h.post(h.focusPlayerIdx(), gameRoute(h, "refresh-assets"), map[string]any{"asset_ids": []int64{}})
	},
}

// The Main Event ends from an ended turn or, under an Explosive Finale, from row 13 ending
// itself. Each thing is left standing, the exit is tried, then it is settled and tried again.
func TestMoveAudit_MainEventEndsWithNothingLeftOpen(t *testing.T) {
	finale := func(t *testing.T, h *planLifecycle) {
		mode := EndingModeExplosiveFinale
		require.NoError(t, h.q.SetEndingMode(context.Background(), dbgen.SetEndingModeParams{
			ID: h.tg.Game.ID, EndingMode: &mode,
		}))
		broadcastRowState(context.Background(), h.q, h.manager, h.tg.Game.ID)
	}
	exits := map[string]func(*testing.T, *planLifecycle){"finale": finale}
	for name, end := range turnEnds {
		exits[name] = func(t *testing.T, h *planLifecycle) { end(t, h) }
	}
	for kind, block := range mainEventBlockers {
		for name, exit := range exits {
			// A finale's row 13 has no turns, so no scene can be set on it. The one way to have
			// both is /endgame switching the mode mid-row, a route no screen calls: the next
			// move then begins the Shake-Up with the scene open
			// (docs/work/later/write-routes-no-screen-calls.md).
			if name == "finale" && kind == leftOpenScene {
				continue
			}
			t.Run(name+" with "+string(kind), func(t *testing.T) {
				h := onRowThirteen(t, kind)
				settle := block(t, h)
				exit(t, h)
				require.Equalf(t, model.PhaseMainEvent, h.phase(t), "the Main Event ended with %s", kind)
				settle()
				exit(t, h)
				require.Equalf(t, model.PhaseShakeUp, h.phase(t),
					"settled, the Main Event should end: the case proves nothing otherwise")
			})
		}
	}
}

// A plan pending behind one whose follow-up scene is over does not stop the turn ending:
// the pass lands, and it is the row that has to hold. A lone pending plan never gets this
// far, because the row state refuses the pass first.
func TestMoveAudit_ASecondPlanHoldsTheLastRow(t *testing.T) {
	ctx := context.Background()
	for name, endTurn := range turnEnds {
		t.Run(name, func(t *testing.T) {
			h := onRowThirteen(t, leftOpenScene) // no scene yet
			first := auditPlan(t, h, model.PlanMakeIntroductions, model.PlanResolved)
			second := auditPlan(t, h, model.PlanMakeIntroductions, model.PlanPending)
			scene, err := h.q.CreateScene(ctx, dbgen.CreateSceneParams{
				GameID: h.tg.Game.ID, RowNumber: h.tg.Game.CurrentRow,
				FocusPlayerID:  h.tg.Players[h.focusPlayerIdx()].ID,
				LocationCustom: new("The hall"), TimeElapsed: new(model.TimeHours), ResolvedPlanID: &first.ID,
			})
			require.NoError(t, err)
			require.NoError(t, h.q.EndScene(ctx, scene.ID))

			code, body := endTurn(t, h)
			require.Equalf(t, http.StatusOK, code, "the turn has to end for the row's own check to run: %v", body)
			require.Equal(t, model.PhaseMainEvent, h.phase(t), "the Main Event ended with a plan still to resolve")

			setAuditPlanStatus(t, h, second.ID, model.PlanCancelled)
			h.finishTurnScene(h.focusPlayerIdx())
			code, body = endTurn(t, h)
			require.Equalf(t, http.StatusOK, code, "the next turn: %v", body)
			require.Equal(t, model.PhaseShakeUp, h.phase(t),
				"settled, the Main Event should end: the case proves nothing otherwise")
		})
	}
}

// A whole Shake-Up through the deployed routes: every roller rolls, then in each category one
// player spends their last token, until the last commit ends the game. Only the tokens are
// set by hand, to keep it short.
func TestMoveAudit_ShakeUpEndsWithNothingLeftOpen(t *testing.T) {
	ctx := context.Background()
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(publicRecordRowCount)
	h.finishTurnScene(0)
	code, body := h.post(0, gameRoute(h, "pass-focus"), nil)
	require.Equalf(t, http.StatusOK, code, "the last pass: %v", body)
	require.Equal(t, model.PhaseShakeUp, h.phase(t))

	// The last seat ranks lowest, so it can still bump a rank up in every category.
	const spender = 2
	bumps := map[string]string{
		gamepkg.ShakeUpCategoryEsteem:    gamepkg.ShakeUpOptBumpKnowledge,
		gamepkg.ShakeUpCategoryKnowledge: gamepkg.ShakeUpOptBumpPower,
		gamepkg.ShakeUpCategoryPower:     gamepkg.ShakeUpOptBumpEsteem,
	}
	for range 30 {
		g, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
		require.NoError(t, err)
		if g.Phase != model.PhaseShakeUp {
			break
		}
		if *g.ShakeUpStep == gamepkg.ShakeUpStepRolling {
			roll, err := h.q.GetOpenShakeUpRollByGame(ctx, g.ID)
			require.NoError(t, err)
			roller := slices.IndexFunc(h.tg.Players, func(p dbgen.Player) bool { return p.ID == roll.ActorID })
			code, body = h.post(roller, rollPath(roll.ID, "ready"), map[string]any{"is_ready": true})
			require.Equalf(t, http.StatusOK, code, "roll: %v", body)
			continue
		}
		tokens := make([]int16, len(h.tg.Players))
		tokens[spender] = 1
		setShakeUpTokens(t, h.q, g.ID, h.tg.Players, tokens)
		code, body = h.post(spender, gameRoute(h, "shake-up/spend"),
			map[string]any{"option_key": bumps[*g.ShakeUpCategory]})
		require.Equalf(t, http.StatusOK, code, "spend: %v", body)
		spend, err := h.q.GetOpenShakeUpSpend(ctx, g.ID)
		require.NoError(t, err)
		code, body = h.post(spender, gameRoute(h, "shake-up/commit"), map[string]any{"spend_id": spend.ID})
		require.Equalf(t, http.StatusOK, code, "commit: %v", body)
	}
	require.Equal(t, model.PhaseEnded, h.phase(t), "the walk did not reach the end")
	require.NotEmpty(t, leftoverCounts)
	for kind, query := range leftoverCounts {
		var n int
		require.NoError(t, h.pool.QueryRow(ctx, query, h.tg.Game.ID).Scan(&n))
		assert.Zerof(t, n, "the game ended with %s", kind)
	}
}

// phaseChanges is what moves a game to another phase, or advances the row towards the
// Shake-Up: the phase query, BeginShakeUp, the row-advance queries and the functions around
// them. SetCurrentRow is left out: it places the marker and begins nothing. A new wrapper
// around one of these has to be added here, or its callers go unseen.
var phaseChanges = []string{
	"SetGamePhase", "BeginShakeUp", "AdvanceRow", "AdvanceRowFrom",
	"finishRowAdvance", "advanceRowInner", "advanceRowFromRead", "advanceRowFromReadThen",
}

// phaseSetters is every production function that uses one of phaseChanges, as
// "file:function". A new one needs an exit case above, or a line saying why nothing can be
// left open behind it.
var phaseSetters = []string{
	"handler/dev.go:devAdvanceRowReally",                 // dev only
	"handler/dev_prologue.go:devSeedPrologueTable",       // dev only
	"handler/ending_vote.go:resolveEndingVoteIfComplete", // the vote is at row 7 → 8: never past 13
	"handler/finale.go:finaleTerminalAdvance",            // tried above: finale
	"handler/phases.go:StartPrologue",                    // lobby → prologue: nothing yet
	"handler/phases.go:advanceToMainEvent",               // prologue → main_event: nothing yet
	"handler/shake_up.go:BeginShakeUp",                   // main_event → shake_up
	"handler/shake_up.go:maybeAdvanceShakeUpCategory",    // shake_up → ended: tried above
	"handler/turn.go:PassFocus",                          // tried above: pass
	"handler/turn.go:advanceRowFromRead",                 // a wrapper
	"handler/turn.go:advanceRowFromReadThen",             // a wrapper
	"handler/turn.go:advanceRowInner",                    // a wrapper
	"handler/turn.go:finishFocusPass",                    // tried above: refresh
	"handler/turn.go:finishRowAdvance",                   // calls BeginShakeUp
}

func TestMoveAudit_EveryPhaseSetterIsListed(t *testing.T) {
	var found []string
	fset := token.NewFileSet()
	require.NoError(t, filepath.WalkDir("..", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel := strings.TrimPrefix(filepath.ToSlash(path), "../")
		if d.IsDir() {
			// gametest seeds test games; db/gen is the query itself.
			if rel == "frontend" || rel == "gametest" || rel == "db/gen" || strings.HasPrefix(d.Name(), ".") &&
				d.Name() != ".." {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		file, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok {
				continue
			}
			ast.Inspect(fn, func(n ast.Node) bool {
				name := ""
				switch x := n.(type) {
				case *ast.SelectorExpr:
					name = x.Sel.Name
				case *ast.Ident:
					if x != fn.Name {
						name = x.Name
					}
				}
				site := rel + ":" + fn.Name.Name
				if slices.Contains(phaseChanges, name) && !slices.Contains(found, site) {
					found = append(found, site)
				}
				return true
			})
		}
		return nil
	}))
	require.NotEmpty(t, found, "the scan read nothing")
	assert.ElementsMatch(t, phaseSetters, found,
		"a function sets the phase or advances the row and isn't listed, or a listed one no longer "+
			"does: list a new one in phaseSetters with its reason, and add an exit case too if it "+
			"can leave something open; take out one that no longer does")
}
