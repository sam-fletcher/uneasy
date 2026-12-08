//go:build integration

package handler

// handler/finale_integration_test.go — Explosive Finale mechanics, backend
// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §3–§6, Session 3).
//
// Two things are under test here and they are two halves of one rule:
//
//  1. the mode-aware overflow decision — the prep grid must grey out exactly
//     what a prepare call would reject, for every ending mode × slot state; and
//  2. what happens when a plan falls through — the token comes off the shield,
//     the preparer can't re-pick that type on that row, and the log says so.

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// ── Helpers ──────────────────────────────────────────────────────────────────

// setEndingMode settles the game's ending mode directly (the table vote is
// covered by ending_vote_integration_test.go; these tests start from a settled
// mode). Pass "" to clear it back to an unsettled game.
func setEndingMode(t *testing.T, h *planLifecycle, mode string) {
	t.Helper()
	var m *string
	if mode != "" {
		m = &mode
	}
	require.NoError(t, h.q.SetEndingMode(context.Background(), dbgen.SetEndingModeParams{
		ID: h.tg.Game.ID, EndingMode: m,
	}))
}

// spendFinaleSlot plants a finished bonus plan for the player, which is what
// "your slot is spent" means — the accounting is derived from plans, never from
// a flag on the player.
func spendFinaleSlot(t *testing.T, h *planLifecycle, playerIdx int) {
	t.Helper()
	ctx := context.Background()
	row := int16(publicRecordRowCount)
	plan, err := h.q.CreatePlan(ctx, dbgen.CreatePlanParams{
		GameID:        h.tg.Game.ID,
		PlanType:      model.PlanSpreadPropaganda,
		Category:      model.CategoryEsteem,
		PreparerID:    h.tg.Players[playerIdx].ID,
		RowNumber:     &row,
		PreparedAtRow: h.tg.Game.CurrentRow,
	})
	require.NoError(t, err)
	require.NoError(t, h.q.SetPlanFinaleBonus(ctx, plan.ID))
}

// prepareRaw drives prepare-plan as the current focus player WITHOUT asserting
// success — these tests care about the rejections as much as the acceptances.
func prepareRaw(h *planLifecycle, req PreparePlanRequest) (int, map[string]any) {
	h.finishTurnScene(h.focusPlayerIdx()) // prepare-plan opens only once the turn's scene is over
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/prepare-plan"
	return h.post(h.focusPlayerIdx(), path, req)
}

// gridEntry runs the prep grid's own eligibility pipeline for one plan type as
// players[idx] — the exact call GET /plan-eligibility makes per tile.
func gridEntry(
	t *testing.T,
	h *planLifecycle,
	idx int,
	planType model.PlanType,
) (reason string, targetRow int16, finaleBonus bool) {
	t.Helper()
	ctx := context.Background()
	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	ph, ok := GetHandler(planType)
	require.True(t, ok)
	board, err := loadEligibilityBoard(ctx, h.q, game.ID)
	require.NoError(t, err)
	why, targetRow, finaleBonus := planIneligibilityReason(board, &game, h.tg.Players[idx].ID, planType, ph, false)
	return why.Reason, targetRow, finaleBonus
}

// gamePostBodies returns every system post body for the game, newest last.
func gamePostBodies(t *testing.T, h *planLifecycle) []string {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	var out []string
	for _, p := range posts {
		if p.SystemCode != nil {
			out = append(out, *p.SystemCode+" | "+p.Body)
		}
	}
	return out
}

// declareWarOverflowing prepares a Make War from players[preparerIdx] against
// players[enemyIdx] and drives its delay reveal to a face that lands past row
// 13. Returns the plan id.
func declareWarOverflowing(t *testing.T, h *planLifecycle, preparerIdx, enemyIdx int, face int16) int64 {
	t.Helper()
	h.setFocus(preparerIdx)
	notes := "past the end of the record"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{h.tg.Players[enemyIdx].ID},
		PreparationNotes: &notes,
	})
	require.Nil(t, plan.RowNumber, "a war declaration takes no row until its reveal closes")

	mw := loadResolutionData(plan.ResolutionData).MakeWar
	require.NotNil(t, mw)
	require.NotNil(t, mw.DelayRevealID)
	revPath := "/api/reveals/" + strconv.FormatInt(*mw.DelayRevealID, 10) + "/submit"
	for _, idx := range []int{preparerIdx, enemyIdx} {
		code, body := h.post(idx, revPath, map[string]any{"face": face})
		require.Equalf(t, http.StatusOK, code, "reveal submit: %v", body)
	}
	return plan.ID
}

// ── §3/§4: the mode-aware overflow decision ──────────────────────────────────

// TestFinaleRow8_HostFestivityMirrorsAcrossModes walks the row-8 case the
// deadline was chosen for: at row 8 Host Festivity (delay 6) is the ONLY plan
// that overflows, so it is the whole of the mode's effect on the grid that row.
//
// Each case asserts the grid and the prepare call agree — that mirror is the
// point of routing both through planOverflowOutcome, and it is what the audit
// found broken (the grid was mode-blind, so choosing Explosive Finale un-greyed
// nothing).
func TestFinaleRow8_HostFestivityMirrorsAcrossModes(t *testing.T) {
	cases := []struct {
		name      string
		mode      string
		slotSpent bool
		// wantReason "" means the tile stays live and the prepare succeeds.
		wantReason string
		// wantPrepareErr overrides the expected prepare rejection where it
		// legitimately differs from the tile's text; empty means "the same
		// sentence", which is the rule everywhere else.
		wantPrepareErr string
	}{
		{
			// The one case where the two texts differ on purpose: the tile has
			// nowhere to put the structured endgame_choice_required body, so it
			// falls back to the plain row-room wording. Unreachable in normal
			// play — the vote settles the mode before row 8 begins — and only
			// reachable at all through the dev fast-forward.
			name:           "unsettled mode greys out and 409s",
			mode:           "",
			wantReason:     "no room on the public record (would exceed row 13)",
			wantPrepareErr: "plan would land past row 13, and the table has not settled how the game ends",
		},
		{
			name: "smooth landing names the mode",
			mode: EndingModeSmoothLanding,
			wantReason: "under a Smooth Landing no plan may land past row 13 — " +
				"choose a different plan, or don't prepare anything",
		},
		{
			name: "explosive finale with the slot free clamps to row 13",
			mode: EndingModeExplosiveFinale,
		},
		{
			name:       "explosive finale with the slot spent refuses",
			mode:       EndingModeExplosiveFinale,
			slotSpent:  true,
			wantReason: "you have already used your one Explosive Finale plan",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			h.jumpToRow(8)
			setEndingMode(t, h, tc.mode)
			focus := h.focusPlayerIdx()
			if tc.slotSpent {
				spendFinaleSlot(t, h, focus)
			}

			reason, targetRow, bonus := gridEntry(t, h, focus, model.PlanHostFestivity)
			require.Equal(t, tc.wantReason, reason, "prep grid reason")

			notes := "a grand ball at the end of the world"
			code, body := prepareRaw(h, PreparePlanRequest{
				PlanType:         model.PlanHostFestivity,
				PreparationNotes: &notes,
			})

			if tc.wantReason != "" {
				wantErr := tc.wantPrepareErr
				if wantErr == "" {
					wantErr = tc.wantReason
				}
				require.Equal(t, http.StatusConflict, code, "prepare should mirror the grid: %v", body)
				require.Equal(t, wantErr, body["error"],
					"the grid's reason and the prepare rejection must be the same sentence")
				require.False(t, bonus)
				return
			}

			// Allowed: clamped onto row 13, and marked as the one bonus plan.
			require.Equalf(t, http.StatusCreated, code, "prepare: %v", body)
			require.Equal(t, int16(publicRecordRowCount), targetRow, "grid target row")
			require.True(t, bonus, "the grid must mark a tile that would spend the slot")

			plans, err := h.q.ListPlansByGame(context.Background(), h.tg.Game.ID)
			require.NoError(t, err)
			require.Len(t, plans, 1)
			require.NotNil(t, plans[0].RowNumber)
			require.Equal(t, int16(publicRecordRowCount), *plans[0].RowNumber,
				"an Explosive Finale plan lands on row 13, not its own row")
			require.True(t, plans[0].IsFinaleBonus, "the plan is the slot accounting")
		})
	}
}

// TestFinaleRow8_SlotIsOnePerPlayer: spending the slot closes it for that
// player only. The grid and prepare agree on the refusal, and a different
// player's slot is untouched — the accounting is per preparer.
func TestFinaleRow8_SlotIsOnePerPlayer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(8)
	setEndingMode(t, h, EndingModeExplosiveFinale)

	first := h.focusPlayerIdx()

	// Before spending: Exchange Courtiers (delay 5) still fits at row 8, so it
	// is neither refused nor marked.
	reason, targetRow, bonus := gridEntry(t, h, first, model.PlanExchangeCourtiers)
	require.Empty(t, reason)
	require.Equal(t, int16(publicRecordRowCount), targetRow, "8 + 5 = 13 fits exactly")
	require.False(t, bonus, "a plan that fits is never a bonus plan")

	notes := "a grand ball"
	code, body := prepareRaw(h, PreparePlanRequest{
		PlanType:         model.PlanHostFestivity,
		PreparationNotes: &notes,
	})
	require.Equalf(t, http.StatusCreated, code, "first bonus plan: %v", body)

	// Preparing is the focus player's step-5 action, so it auto-passes focus and
	// (with no plans left on row 8) advances the row. Pin the row so the
	// assertions below don't ride on that side effect.
	h.jumpToRow(9) // now Exchange Courtiers (delay 5) overflows too

	// The spender is done: every overflowing tile is now refused with the slot
	// message rather than a row-room one.
	reason, _, bonus = gridEntry(t, h, first, model.PlanExchangeCourtiers)
	require.Equal(t, "you have already used your one Explosive Finale plan", reason)
	require.False(t, bonus)

	// A different player still holds theirs.
	other := (first + 1) % len(h.tg.Players)
	reason, targetRow, bonus = gridEntry(t, h, other, model.PlanExchangeCourtiers)
	require.Empty(t, reason)
	require.Equal(t, int16(publicRecordRowCount), targetRow)
	require.True(t, bonus)
}

// TestFinale_DiceDelayTilesAreNeverMarked: Make War and Clandestinely Liaise
// report target_row -1 and are never marked as bonus plans at prep time —
// whether they overflow is the reveal's business (§4). With the slot free they
// stay live even where every possible delay overflows; with it spent they are
// refused, because then every outcome is a guaranteed fall-through.
func TestFinale_DiceDelayTilesAreNeverMarked(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	setEndingMode(t, h, EndingModeExplosiveFinale)
	h.jumpToRow(publicRecordRowCount) // row 13: even MinDelay 1 overflows
	focus := h.focusPlayerIdx()

	reason, targetRow, bonus := gridEntry(t, h, focus, model.PlanMakeWar)
	require.Empty(t, reason, "with the slot free the declaration is no longer futile — it collapses")
	require.Equal(t, int16(-1), targetRow, "a dice-delay plan reports no row until its reveal")
	require.False(t, bonus, "a dice-delay tile can't be marked: the reveal decides")

	spendFinaleSlot(t, h, focus)
	reason, _, bonus = gridEntry(t, h, focus, model.PlanMakeWar)
	require.Equal(t, "you have already used your one Explosive Finale plan", reason,
		"with the slot spent every delay is a guaranteed fall-through, so refuse it up front")
	require.False(t, bonus)
}

// ── §5/§6: the dice-delay collapse and the fall-through ──────────────────────

// TestFinale_DiceOverflowCollapsesAndSpendsSlot: the one place a slot is spent
// without an explicit choice. It must land on row 13, mark the plan, and say so
// in the log.
func TestFinale_DiceOverflowCollapsesAndSpendsSlot(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeExplosiveFinale)

	planID := declareWarOverflowing(t, h, 0, 2, 5) // 9 + 5 = 14

	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(t, err)
	require.Equal(t, model.PlanPending, plan.Status, "the declaration stands")
	require.NotNil(t, plan.RowNumber)
	require.Equal(t, int16(publicRecordRowCount), *plan.RowNumber, "collapsed onto row 13")
	require.True(t, plan.IsFinaleBonus, "the collapse spends the slot")

	bodies := gamePostBodies(t, h)
	require.True(t, anyContains(bodies, "plan.finale_collapse"),
		"a slot spent without an explicit choice must be stated in the log: %v", bodies)
	require.True(t, anyContains(bodies, "spends"), "the post must name the spend: %v", bodies)

	// And the slot really is spent: an overflowing prepare is now refused.
	reason, _, _ := gridEntry(t, h, 0, model.PlanExchangeCourtiers) // delay 5 from row 9 → 14
	require.Equal(t, "you have already used your one Explosive Finale plan", reason)
}

// TestFinale_DiceOverflowFallsThroughWhenSlotSpent: the status quo, kept. With
// no slot to collapse onto, the plan falls through — and everything §6 asks for
// happens: the token comes off the shield, the preparer is blocked from
// re-picking that type on this row (but not the next), and the log post names
// the cause, the token and what the preparer may do.
func TestFinale_DiceOverflowFallsThroughWhenSlotSpent(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeExplosiveFinale)
	spendFinaleSlot(t, h, 0)

	planID := declareWarOverflowing(t, h, 0, 2, 5) // 9 + 5 = 14, no slot left
	ctx := context.Background()

	plan, err := h.q.GetPlanByID(ctx, planID)
	require.NoError(t, err)
	require.Equal(t, model.PlanCancelled, plan.Status, "the declaration fell through")
	require.Nil(t, plan.RowNumber, "a fallen-through plan holds no row — it never reaches the record")
	require.False(t, plan.IsFinaleBonus)

	// The shield is clear: no token for a plan that wasn't actually prepared.
	tokens, err := h.q.ListPlanTokensByType(ctx, dbgen.ListPlanTokensByTypeParams{
		GameID: h.tg.Game.ID, PlanType: model.PlanMakeWar,
	})
	require.NoError(t, err)
	require.Empty(t, tokens, "the plan token must come off the shield on a fall-through")

	// The log is the whole account the table gets, so it carries all three parts.
	bodies := gamePostBodies(t, h)
	require.True(t, anyContains(bodies, "plan.cancelled"), "%v", bodies)
	require.True(t, anyContains(bodies, "fell through"), "%v", bodies)
	require.True(t, anyContains(bodies, "past row 13"), "the cause: %v", bodies)
	require.True(t, anyContains(bodies, "token comes off the shield"), "the token: %v", bodies)
	require.True(t, anyContains(bodies, "may still prepare a different plan or refresh assets"),
		"the turn is not spent: %v", bodies)
	require.True(t, anyContains(bodies, "this row"), "the re-pick block: %v", bodies)
	for _, b := range bodies {
		if strings.HasPrefix(b, "plan.cancelled") {
			require.NotContains(t, b, "cancelled.",
				`player-facing copy says "fell through", never "cancelled"`)
		}
	}

	// The preparer may not re-declare this row — the faces are chosen, not
	// rolled, so a free retry would make the reveal meaningless.
	reason, _, _ := gridEntry(t, h, 0, model.PlanMakeWar)
	require.Equal(t,
		"this plan fell through on this row — prepare a different one, or try this again on a later row",
		reason)

	// A DIFFERENT plan type is fine on the same row.
	reason, _, _ = gridEntry(t, h, 0, model.PlanExchangeCourtiers)
	require.NotContains(t, reason, "fell through")

	// And the same type is fine again next row.
	h.jumpToRow(10)
	reason, _, _ = gridEntry(t, h, 0, model.PlanMakeWar)
	require.Empty(t, reason, "the block is scoped to the row the plan fell through on")
}

// TestFinale_FallThroughFreesTheShieldForLowerRanks: the token removal is not
// only for the preparer. While it lingered, every LOWER-ranked player was
// locked out of that plan type until the next engrailed line — for a plan that
// never happened.
func TestFinale_FallThroughFreesTheShieldForLowerRanks(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeSmoothLanding)
	ctx := context.Background()

	// players[0] outranks players[1] in power, which is Make War's category.
	pinPowerRank(t, h, h.tg.Players[0].ID, 1)
	pinPowerRank(t, h, h.tg.Players[1].ID, 2)

	declareWarOverflowing(t, h, 0, 2, 5) // 9 + 5 = 14, Smooth Landing → falls through

	ok, reason, err := checkPlanEligible(ctx, h.q, h.tg.Game.ID, h.tg.Players[1].ID,
		h.tg.Game.CurrentRow, model.PlanMakeWar, model.CategoryPower)
	require.NoError(t, err)
	require.Truef(t, ok, "a lower-ranked player must be free to take the shield: %s", reason)
}

// ── §5: row 13 runs without scenes ───────────────────────────────────────────

// queueRow13Plan puts one already-prepared plan on row 13 for players[idx] at a
// fixed row order. Preparation is covered above; these tests start from the
// board state row 13 inherits — a pile of plans and, under an Explosive Finale,
// no turns left in which to have prepared any more.
func queueRow13Plan(t *testing.T, h *planLifecycle, idx int, order int16) int64 {
	t.Helper()
	ctx := context.Background()
	plan := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[idx],
		model.PlanSpreadPropaganda, model.CategoryEsteem, publicRecordRowCount)
	// createPlanOnRow leaves row_order at 0 for every plan; set it explicitly so
	// "back to back" has a defined order to be asserted against.
	require.NoError(t, h.q.SetPlanRowAndOrder(ctx, dbgen.SetPlanRowAndOrderParams{
		ID: plan.ID, RowNumber: new(int16(publicRecordRowCount)), RowOrder: order,
	}))
	return plan.ID
}

// finishResolvingPlan drives the plan the row is currently resolving through to
// done via the real completion route: the auto-kickoff already created its roll,
// so force the outcome and complete. No make-choice — these tests are about what
// happens BETWEEN plans, not inside one.
func finishResolvingPlan(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	roll, err := h.q.GetDiceRollByPlanID(context.Background(), &planID)
	if err != nil {
		// A plan with a pre-roll step parks without a roll; the preparer casts it.
		cast := h.castPreRoll(planID)
		require.NotNil(t, cast, "the kickoff should have created the plan's roll")
		roll = *cast
	}
	h.forceRoll(roll.ID, makeOutcome, 0)
	// A made Spread Propaganda applies itself with the dice and then owes its
	// artifact (the step that carries the narration) before it can complete.
	plan, err := h.q.GetPlanByID(context.Background(), planID)
	require.NoError(t, err)
	if sp := loadResolutionData(plan.ResolutionData).SpreadPropaganda; sp != nil && sp.ArtifactRequired {
		code, body := h.post(h.preparerIdxFor(planID), "/api/plans/"+strconv.FormatInt(planID, 10)+"/create-artifact",
			map[string]any{"narration": "Society shifts.", "name": "The Shift", "marginalia": []string{"a mark"}})
		require.Equalf(t, http.StatusOK, code, "create-artifact: %v", body)
		return // the artifact was its last step: the plan resolved itself
	}
	h.complete(planID)
}

// createTurnScene drives POST /tables/{id}/scenes as the focus player and
// returns the raw status + body: under an Explosive Finale row 13 this is a
// rejection, and under a Smooth Landing the same call must still work.
func createTurnScene(t *testing.T, h *planLifecycle) (int, map[string]any) {
	t.Helper()
	focus := h.focusPlayerIdx()
	holding, err := h.q.CreateAsset(context.Background(), dbgen.CreateAssetParams{
		GameID:    h.tg.Game.ID,
		OwnerID:   h.tg.Players[focus].ID,
		CreatorID: h.tg.Players[focus].ID,
		AssetType: model.AssetHolding,
		Name:      "The Last Hall",
	})
	require.NoError(t, err)
	return h.post(focus, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/scenes", map[string]any{
		"situation":           "A quiet moment before the storm.",
		"location_holding_id": holding.ID,
		"time_elapsed":        "moments",
		"present_peer_ids":    []int64{},
	})
}

// TestFinaleRow13_PlansResolveBackToBackIntoTheShakeUp is the finale run itself:
// three plans piled onto row 13 resolve one after another with no turn between
// them, and the row then ends itself into the Shake-Up.
//
// The last part is the load-bearing one. Every other row ends because the focus
// player passed after the last plan; row 13 under this mode has no turn to pass,
// so without the terminal advance the table would sit on a finished row forever.
func TestFinaleRow13_PlansResolveBackToBackIntoTheShakeUp(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	h.jumpToRow(publicRecordRowCount)
	setEndingMode(t, h, EndingModeExplosiveFinale)

	ids := []int64{
		queueRow13Plan(t, h, 0, 0),
		queueRow13Plan(t, h, 1, 1),
		queueRow13Plan(t, h, 2, 2),
	}
	for _, id := range ids {
		// How they got there: each is somebody's one Explosive Finale plan.
		require.NoError(t, h.q.SetPlanFinaleBonus(ctx, id))
	}

	// Row 13 opens the way it does in play — off the row-advance broadcast.
	broadcastRowState(ctx, h.q, h.manager, h.tg.Game.ID)

	for i, id := range ids {
		// Each plan is already mid-resolution when its turn comes: the previous
		// one's completion chained straight into it, with no follow-scene turn
		// standing in between. A plan still 'pending' here would mean the row was
		// waiting on a turn that this mode does not have. Ordering falls out of
		// the same assertion — the kickoff always takes the lowest row_order.
		plan, err := h.q.GetPlanByID(ctx, id)
		require.NoError(t, err)
		require.Equalf(t, model.PlanResolving, plan.Status,
			"plan %d must be kicked off straight off the back of the last one", i+1)
		finishResolvingPlan(t, h, id)
	}

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Equal(t, model.PhaseShakeUp, game.Phase,
		"the last plan ends the row, and row 13 hands off to the Shake-Up")
	require.Equal(t, int16(publicRecordRowCount+1), game.CurrentRow)

	// Not one turn-scene was set or owed along the way. (Plan-scenes are a
	// different thing — they belong to a plan's own resolution and close with
	// it; what this mode removes is the focus player's turn.)
	scenes, err := h.q.ListScenesForRow(ctx, dbgen.ListScenesForRowParams{
		GameID: h.tg.Game.ID, RowNumber: publicRecordRowCount,
	})
	require.NoError(t, err)
	for _, s := range scenes {
		require.NotEqualf(t, model.SceneKindTurn, s.Kind,
			"an Explosive Finale's row 13 has no turn-scenes (scene %d)", s.ID)
	}

	// The table is told why the row ended with nobody passing focus — otherwise
	// the log's only account of it is the Shake-Up appearing out of nowhere.
	bodies := gamePostBodies(t, h)
	require.True(t, anyContains(bodies, "finale.row_complete"), "%v", bodies)
	require.True(t, anyContains(bodies, "no turns and no scenes"), "%v", bodies)
}

// TestFinaleTerminalAdvance_ConcurrentRunsPostTheRowCompleteLineOnce: two
// broadcastRowState calls on a finished row 13 both pass finaleTerminalAdvance's
// checks. The advance is conditional on the row read, so one wins it; the log
// line must be made by that one only, and still read before the Shake-Up's own
// boundary post and anchored to row 13. Fresh game each round: the race is a
// window, so it needs many tries to be hit, and one game cannot be advanced twice.
func TestFinaleTerminalAdvance_ConcurrentRunsPostTheRowCompleteLineOnce(t *testing.T) {
	ctx := context.Background()
	const rounds, runs = 40, 6
	for round := range rounds {
		h := newPlanLifecycle(t, 3)
		h.jumpToRow(publicRecordRowCount)
		setEndingMode(t, h, EndingModeExplosiveFinale)
		gameID := h.tg.Game.ID

		var wg sync.WaitGroup
		start := make(chan struct{})
		for range runs {
			wg.Go(func() {
				<-start
				finaleTerminalAdvance(ctx, h.q, h.manager, gameID)
			})
		}
		close(start)
		wg.Wait()

		// First, because it is the cause: a run that read the game after the winner's
		// claim (row 14, phase still main_event) must not advance it again to 15.
		game, err := h.q.GetGameByID(ctx, gameID)
		require.NoError(t, err)
		require.Equalf(t, int16(publicRecordRowCount+1), game.CurrentRow, "round %d: the row advanced once", round)
		require.Equalf(t, model.PhaseShakeUp, game.Phase, "round %d", round)

		complete := postsWithCode(t, h.q, gameID, "finale.row_complete")
		require.Lenf(t, complete, 1, "round %d: the row-complete line is posted once", round)
		require.NotNilf(t, complete[0].RowNumber, "round %d: and stays anchored to row 13", round)
		require.EqualValues(t, publicRecordRowCount, *complete[0].RowNumber)

		began := postsWithCode(t, h.q, gameID, "shake_up.began")
		require.Lenf(t, began, 1, "round %d: the Shake-Up starts once", round)
		require.Lessf(t, complete[0].ID, began[0].ID,
			"round %d: the line reads before the Shake-Up's own posts", round)
		for _, p := range postsWithCode(t, h.q, gameID, "shake_up.category") {
			require.Lessf(t, complete[0].ID, p.ID, "round %d: nor after the Shake-Up's boundary", round)
		}
	}
}

// TestFinaleRow13_SceneIsRefused: the API-level half of "no scenes on row 13".
// The row state never offers one, so this is the direct call that bypasses the
// UI — the same shape of guard as every other rulebook-ordering check in
// validateSceneTiming.
func TestFinaleRow13_SceneIsRefused(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(publicRecordRowCount)
	setEndingMode(t, h, EndingModeExplosiveFinale)

	code, body := createTurnScene(t, h)
	require.Equalf(t, http.StatusConflict, code, "row 13 has no scenes under this mode: %v", body)
	require.Contains(t, body["error"], "row 13 has no scenes")

	// And with no plans left there is nothing else either: the row is simply
	// over, which is the kind broadcastRowState turns into the advance.
	require.Equal(t, model.RowStateFinaleRowComplete, h.rowState().Kind)
}

// TestSmoothLandingRow13_IsUnchanged is the control. Everything above is scoped
// to one mode on one row; under a Smooth Landing row 13 is an ordinary row —
// a resolved plan owes its follow-scene, the scene is accepted, and nothing
// advances until somebody passes focus.
func TestSmoothLandingRow13_IsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	h.jumpToRow(publicRecordRowCount)
	setEndingMode(t, h, EndingModeSmoothLanding)

	id := queueRow13Plan(t, h, 0, 0)
	broadcastRowState(ctx, h.q, h.manager, h.tg.Game.ID)
	finishResolvingPlan(t, h, id)

	require.Equal(t, model.RowStateSceneSetting, h.rowState().Kind,
		"row 13 still runs turns under a Smooth Landing")

	code, body := createTurnScene(t, h)
	require.Equalf(t, http.StatusCreated, code, "the scene must still be accepted: %v", body)

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Equal(t, model.PhaseMainEvent, game.Phase, "nothing auto-advances into the Shake-Up")
	require.Equal(t, int16(publicRecordRowCount), game.CurrentRow)
}

// ── The deferred focus pass ──────────────────────────────────────────────────
//
// A declaration is not a preparation until its delay reveal settles, so
// PreparePlan holds the focus marker and passFocusAfterDelayReveal makes the
// pass once the outcome is known. The three tests below cover the three states
// that follow from that: paused, spent, returned.

// TestDelayReveal_TurnIsPausedNotSpent: while the reveal is open the preparer
// still holds focus — and cannot spend it. Prepare, refresh and pass are all
// refused, so the paused turn can't buy a second action through the API (the
// UI never offers one: row state is await_delay_reveal).
func TestDelayReveal_TurnIsPausedNotSpent(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeSmoothLanding)
	ctx := context.Background()

	h.setFocus(0)
	notes := "a declaration in flight"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{h.tg.Players[2].ID},
		PreparationNotes: &notes,
	})
	require.Nil(t, plan.RowNumber)

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.NotNil(t, game.FocusPlayerID)
	require.Equal(t, h.tg.Players[0].ID, *game.FocusPlayerID,
		"the declarer keeps focus while the reveal is open — the plan isn't prepared yet")
	require.Equal(t, model.RowStateAwaitDelayReveal, h.rowState().Kind)

	// A second preparation is refused...
	otherNotes := "and another"
	code, body := prepareRaw(h, PreparePlanRequest{
		PlanType:         model.PlanSpreadPropaganda,
		PreparationNotes: &otherNotes,
	})
	require.Equalf(t, http.StatusConflict, code, "a paused turn must not buy a second plan: %v", body)
	require.Contains(t, body["error"], "delay reveal")

	// ...as is refreshing assets, the other half of step 5...
	code, body = h.post(0, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/refresh-assets",
		map[string]any{"asset_ids": []int64{}})
	require.Equalf(t, http.StatusConflict, code, "a paused turn must not also refresh: %v", body)
	require.Contains(t, body["error"], "delay reveal")

	// ...and so is passing focus.
	code, _ = h.post(0, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/pass-focus", nil)
	require.Equal(t, http.StatusConflict, code)
}

// TestDelayReveal_LandingSpendsTheTurn: when the declaration does land on a row
// it was a real preparation, so the deferred pass fires and the turn moves on
// exactly as any other prepare would have.
func TestDelayReveal_LandingSpendsTheTurn(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeSmoothLanding)
	ctx := context.Background()

	declareWarOverflowing(t, h, 0, 2, 2) // 9 + 2 = 11 — fits, so it lands

	plans, err := h.q.ListPlansByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, plans, 1)
	require.NotNil(t, plans[0].RowNumber)
	require.Equal(t, int16(11), *plans[0].RowNumber)

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.NotNil(t, game.FocusPlayerID)
	require.Equal(t, h.tg.Players[1].ID, *game.FocusPlayerID,
		"the plan landed, so the preparation was real and the turn is spent")
}

// TestFallThrough_TurnReturnsToThePreparer is the owner's ruling of 2026-07-29:
// a plan that falls through was never prepared, so the turn it was going to
// cost is handed back. The preparer keeps focus, lands in post_scene_action —
// the state whose whole meaning is "you may prepare or refresh" — and can do
// either.
//
// (§6 recorded this as already-true. It wasn't: the pass used to happen at
// declaration time. It is true now because PreparePlan defers it.)
func TestFallThrough_TurnReturnsToThePreparer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeSmoothLanding)
	ctx := context.Background()

	// Give the declarer a real turn-scene and end it, so the row state below is
	// the genuine post-scene step rather than the harness's sceneless default.
	h.setFocus(0)
	tablePath := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10)
	holding, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID, CreatorID: h.tg.Players[0].ID,
		AssetType: model.AssetHolding, Name: "The War Room",
	})
	require.NoError(t, err)
	code, body := h.post(0, tablePath+"/scenes", map[string]any{
		"situation":           "A quiet moment before the storm.",
		"location_holding_id": holding.ID,
		"time_elapsed":        "moments",
		"present_peer_ids":    []int64{},
	})
	require.Equalf(t, http.StatusCreated, code, "turn-scene: %v", body)
	code, body = h.post(0, tablePath+"/end-scene", map[string]any{"record_line": "A quiet moment passes."})
	require.Equalf(t, http.StatusOK, code, "end-scene: %v", body)
	require.Equal(t, model.RowStatePostSceneAction, h.rowState().Kind)

	declareWarOverflowing(t, h, 0, 2, 5) // 9 + 5 = 14 — falls through

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.NotNil(t, game.FocusPlayerID)
	require.Equal(t, h.tg.Players[0].ID, *game.FocusPlayerID,
		"nothing was prepared, so nothing was spent — the turn comes back")
	require.Equal(t, int16(9), game.CurrentRow, "and the row has not moved on")

	rs := h.rowState()
	require.Equal(t, model.RowStatePostSceneAction, rs.Kind,
		"back at the step whose meaning is 'prepare a plan or refresh assets'")
	require.Equal(t, []int64{h.tg.Players[0].ID}, rs.ActingPlayerIDs)

	// And the returned turn is usable: a different plan type prepares fine.
	notes := "something that fits"
	code, body = prepareRaw(h, PreparePlanRequest{
		PlanType:         model.PlanMakeIntroductions,
		PeerCount:        1,
		PreparationNotes: &notes,
	})
	require.Equalf(t, http.StatusCreated, code, "the returned turn must be spendable: %v", body)
}

// TestFallThrough_RefreshZeroAssetsAlwaysEndsTheTurn: the guarantee behind the
// re-pick block. A preparer who has nothing left to prepare must still be able
// to end their turn, so "refresh nothing" is always accepted — with no
// leveraged assets to refresh, and with the same plan type still blocked. No
// board state can strand the table.
func TestFallThrough_RefreshZeroAssetsAlwaysEndsTheTurn(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeSmoothLanding)
	ctx := context.Background()

	declareWarOverflowing(t, h, 0, 2, 5) // falls through; turn returns to players[0]

	assets, err := h.q.ListAssetsByGame(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	for _, a := range assets {
		require.False(t, a.OwnerID == h.tg.Players[0].ID && a.IsLeveraged,
			"fixture check: the declarer has nothing to refresh")
	}

	code, body := h.post(0, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+"/refresh-assets",
		map[string]any{"asset_ids": []int64{}})
	require.Equalf(t, http.StatusOK, code, "refreshing nothing must always be available: %v", body)

	game, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.NotNil(t, game.FocusPlayerID)
	require.NotEqual(t, h.tg.Players[0].ID, *game.FocusPlayerID, "the turn ended")
}

// TestPassFocus_BlockedWhileOwnDelayRevealOpen: a preparer must not be able to
// spend their turn while the reveal that decides their plan's fate is still
// open — if it falls through afterwards, the re-pick §6 promises them is gone.
func TestPassFocus_BlockedWhileOwnDelayRevealOpen(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(9)
	setEndingMode(t, h, EndingModeSmoothLanding)

	h.setFocus(0)
	notes := "war, then a decision"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanMakeWar,
		EnemyPlayerIDs:   []int64{h.tg.Players[2].ID},
		PreparationNotes: &notes,
	})
	require.Nil(t, plan.RowNumber)

	// Hand focus back to the declarer (preparing auto-passed it) and try to pass.
	h.setFocus(0)
	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/pass-focus"
	code, body := h.post(0, path, nil)
	require.Equalf(t, http.StatusConflict, code, "pass-focus should be refused: %v", body)
	require.Contains(t, body["error"], "delay reveal")

	// A player with no open reveal of their own is turned away too, by the row-state
	// gate rather than the reveal one: the table is waiting on the reveal, so no
	// turn can end until it settles.
	h.setFocus(1)
	code, body = h.post(1, path, nil)
	require.Equalf(t, http.StatusConflict, code, "nobody passes while the reveal is open: %v", body)
	require.Equal(t, passFocusClosedMessage, body["error"])
}
