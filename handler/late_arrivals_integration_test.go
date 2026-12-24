//go:build integration

package handler

// handler/late_arrivals_integration_test.go — a newcomer Make Introductions' mar delays
// (late_arrivals.go): put on a later row, holding it as it opens, and brought to court in
// one move. An arrival is not a plan (owner, 2026-12-23), so most of these pin what it no
// longer does: take a turn, stand among the plans, or wait its turn between them.

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

func arrivePath(id int64) string {
	return "/api/late-arrivals/" + strconv.FormatInt(id, 10) + "/arrive"
}

func lateArrivalBody() map[string]any { return map[string]any{"marginalia": "road-worn but willing"} }

// miDelayed mars a one-peer introduction, sends its newcomer down the road through the real
// route and brings the record to their row. demands seeds Make Demands on the introduction.
func miDelayed(
	t *testing.T, h *planLifecycle, demands func(prep int, introductionID int64),
) (dbgen.LateArrival, int) {
	t.Helper()
	planID, prep, drafts := miToMar(t, h, 1)
	if demands != nil {
		demands(prep, planID)
	}
	code, body := h.post(prep, miPath(planID, "introductions-mar"),
		map[string]any{"draft_id": drafts[0].ID, "outcome": "delayed"})
	require.Equalf(t, http.StatusOK, code, "delayed: %v", body)
	arrivals, err := h.q.ListLateArrivalsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, arrivals, 1)
	h.jumpToRow(arrivals[0].RowNumber)
	return arrivals[0], prep
}

// seedArrival puts players[idx]'s newcomer on row, from an introduction that ended on row 1.
func seedArrival(t *testing.T, h *planLifecycle, idx int, row int16, name string) dbgen.LateArrival {
	t.Helper()
	origin := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[idx],
		model.PlanMakeIntroductions, model.CategoryKnowledge, 1)
	h.setPlanStatus(origin.ID, model.PlanResolved)
	a, err := h.q.CreateLateArrival(context.Background(), dbgen.CreateLateArrivalParams{
		GameID: h.tg.Game.ID, OriginPlanID: origin.ID, PlayerID: h.tg.Players[idx].ID, RowNumber: row, Name: name,
	})
	require.NoError(t, err)
	return a
}

func (h *planLifecycle) arrive(idx int, a dbgen.LateArrival) {
	h.t.Helper()
	code, body := h.post(idx, arrivePath(a.ID), lateArrivalBody())
	require.Equalf(h.t, http.StatusCreated, code, "%s arrives: %v", a.Name, body)
}

// requireWaitsOn asserts the row is held on a, and on their player alone.
func (h *planLifecycle) requireWaitsOn(a dbgen.LateArrival) {
	h.t.Helper()
	rs := h.rowState()
	require.Equal(h.t, model.RowStateAwaitLateArrival, rs.Kind)
	require.Equal(h.t, &model.RowLateArrival{
		ID: a.ID, Name: a.Name, PlayerID: a.PlayerID, OriginPlanID: a.OriginPlanID,
	}, rs.LateArrival)
	require.Equal(h.t, []int64{a.PlayerID}, rs.ActingPlayerIDs)
}

// ── onto the record ──────────────────────────────────────────────────────────

func TestLateArrival_DelayedGoesOnTheRecordAndNotAmongThePlans(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prep, drafts := miToMar(t, h, 1)
	plans := h.planCount()
	from := h.currentRow()

	code, body := h.post(prep, miPath(planID, "introductions-mar"),
		map[string]any{"draft_id": drafts[0].ID, "outcome": "delayed"})
	require.Equalf(t, http.StatusOK, code, "%v", body)

	h.requireResolved(planID, "mar")
	assert.Equal(t, plans, h.planCount(), "an arrival is not a plan")
	assert.Nil(t, miAssetNamed(t, h, drafts[0].Name), "nobody on the road can be taken, broken or staked")

	arrivals, err := h.q.ListLateArrivalsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, arrivals, 1)
	a := arrivals[0]
	assert.Equal(t, drafts[0].Name, a.Name)
	assert.Equal(t, h.tg.Players[prep].ID, a.PlayerID)
	assert.Equal(t, planID, a.OriginPlanID)
	assert.Nil(t, a.AssetID)
	assert.Greater(t, a.RowNumber, from)
	assert.LessOrEqual(t, a.RowNumber, from+6)

	// The Public Record lists them on their row, and only there.
	code, record := h.get(prep, "/api/tables/"+itoa(h.tg.Game.ID)+"/record")
	require.Equal(t, http.StatusOK, code)
	for _, raw := range record["rows"].([]any) {
		row := raw.(map[string]any)
		want := 0
		if int16(row["row_number"].(float64)) == a.RowNumber {
			want = 1
		}
		assert.Lenf(t, row["arrivals"], want, "row %v", row["row_number"])
	}

	// The line their record entry opens: found by its code and the introduction.
	assert.Equal(t, 1, h.count(`SELECT count(*) FROM scene_posts
		WHERE game_id = $1 AND system_code = $2 AND plan_id = $3 AND row_number = $4 AND body LIKE $5`,
		h.tg.Game.ID, arrivalScheduledCode, planID, from,
		"%"+a.Name+"%was delayed and will arrive on row "+strconv.Itoa(int(a.RowNumber))+"."))
}

// ── the order of a row ───────────────────────────────────────────────────────

// Everything a row can owe at once, in the order it is owed: the cost of battle, the
// newcomers in the order they were delayed (whoever's they are), and then the plans, the
// first of which starts itself. The marker does not move for any newcomer.
func TestLateArrival_HoldsTheRowAfterTheBattleAndBeforeThePlans(t *testing.T) {
	h := newPlanLifecycle(t, 5)
	warPlan, prep, enemy, warRow := seedActiveWar(t, h)
	row := warRow + 1
	for _, idx := range []int{prep, enemy} {
		for i := range 2 {
			h.seedPeer(idx, fmt.Sprintf("Guard %d of %d", i, idx))
		}
	}
	first := seedArrival(t, h, enemy, row, "Sir Oswin")
	second := seedArrival(t, h, prep, row, "Dame Ysolde")
	h.jumpToRow(row)
	planA := h.pendingPlanOnRow(prep, model.PlanSeekAnswers, 0)
	planB := h.pendingPlanOnRow(enemy, model.PlanSeekAnswers, 1)
	focus := h.focusHolder()

	require.Equal(t, model.RowStateAwaitBattleCost, h.rowState().Kind)
	code, body := h.post(enemy, arrivePath(first.ID), lateArrivalBody())
	require.Equalf(t, http.StatusConflict, code, "the cost of battle comes first: %v", body)
	for h.rowState().Kind == model.RowStateAwaitBattleCost {
		payer := warFrontPayer(t, h, mustWarID(t, h, warPlan))
		idx, opponent := prep, enemy
		if payer == h.tg.Players[enemy].ID {
			idx, opponent = enemy, prep
		}
		var free []int64
		assets, err := h.q.ListAssetsByOwner(context.Background(), payer)
		require.NoError(t, err)
		for _, a := range assets {
			if !a.IsLeveraged && !a.IsDestroyed {
				free = append(free, a.ID)
			}
		}
		require.GreaterOrEqual(t, len(free), 2)
		code, body = h.payCost(idx, warPlan, map[string]any{
			"opponent_id": h.tg.Players[opponent].ID, "choice": "leverage_two",
			"asset_id_1": free[0], "asset_id_2": free[1],
		})
		require.Equalf(t, http.StatusOK, code, "pay: %v", body)
	}

	h.requireWaitsOn(first)
	code, body = h.post(prep, arrivePath(second.ID), lateArrivalBody())
	require.Equalf(t, http.StatusConflict, code, "one newcomer at a time: %v", body)
	h.arrive(enemy, first)
	h.requireWaitsOn(second)
	h.requirePlanStatus(planA.ID, model.PlanPending)
	h.arrive(prep, second)

	h.requirePlanStatus(planA.ID, model.PlanResolving)
	h.requirePlanStatus(planB.ID, model.PlanPending)
	assert.Equal(t, focus, h.focusHolder(), "an arrival takes no turn")
}

// A row with nothing else on it is an ordinary row: one turn, for the player who had the
// marker, and ending it moves the record on.
func TestLateArrival_AnEmptyRowStillGetsItsOneTurn(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(6)
	focus := h.focusPlayerIdx()
	other := (focus + 1) % 3
	a := seedArrival(t, h, other, 6, "Sir Oswin")
	h.requireWaitsOn(a)

	h.arrive(other, a)

	h.assertWaitees("the row's own turn", model.RowStateSceneSetting, h.tg.Players[focus].ID)
	h.finishTurnScene(focus)
	code, body := h.post(
		focus,
		"/api/tables/"+itoa(h.tg.Game.ID)+"/refresh-assets",
		map[string]any{"asset_ids": []int64{}},
	)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	assert.EqualValues(t, 7, h.currentRow(), "one turn, and the row is done")
}

// The turn that ends row 4 crosses the ranking update into row 5, which opens on the newcomer.
func TestLateArrival_OpensTheRowAfterARankingUpdate(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(4)
	focus := h.focusPlayerIdx()
	a := seedArrival(t, h, focus, 5, "Sir Oswin")
	require.Equal(t, model.RowStateSceneSetting, h.rowState().Kind, "a newcomer due later holds nothing yet")

	h.finishTurnScene(focus)
	code, body := h.post(
		focus,
		"/api/tables/"+itoa(h.tg.Game.ID)+"/refresh-assets",
		map[string]any{"asset_ids": []int64{}},
	)
	require.Equalf(t, http.StatusOK, code, "%v", body)

	require.EqualValues(t, 5, h.currentRow())
	h.requireWaitsOn(a)
}

// Row 8 opens only once the table has voted on the ending; the newcomer waits behind that.
func TestLateArrival_OnRowEightWaitsForTheEndingVote(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	h.jumpToRow(endgameVoteRow)
	focus := h.focusPlayerIdx()
	a := seedArrival(t, h, focus, endgameVoteRow+1, "Sir Oswin")
	h.finishTurnScene(focus)
	table := "/api/tables/" + itoa(h.tg.Game.ID)
	code, body := h.post(focus, table+"/refresh-assets", map[string]any{"asset_ids": []int64{}})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	require.Equal(t, model.RowStateAwaitEndgameVote, h.rowState().Kind)

	for idx := range h.tg.Players {
		code, body = h.post(idx, table+"/ending-vote", map[string]any{"mode": EndingModeExplosiveFinale})
		require.Lessf(t, code, http.StatusBadRequest, "vote: %v", body)
	}

	require.EqualValues(t, endgameVoteRow+1, h.currentRow())
	h.requireWaitsOn(a)
}

// Row 13 of an Explosive Finale has no turn, so nothing else would stop it running straight
// into the Shake-Up past the newcomer. A Smooth Landing's row 13 has its turn after them.
func TestLateArrival_HoldsRowThirteenInBothEndings(t *testing.T) {
	for _, mode := range []string{EndingModeExplosiveFinale, EndingModeSmoothLanding} {
		t.Run(mode, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			setEndingMode(t, h, mode)
			focus := h.focusPlayerIdx()
			a := seedArrival(t, h, focus, publicRecordRowCount, "Sir Oswin")
			h.jumpToRow(publicRecordRowCount)

			// What every client's action ends with: it must not end the finale's row.
			broadcastRowState(context.Background(), h.q, h.manager, h.tg.Game.ID)
			h.requireWaitsOn(a)

			h.arrive(focus, a)

			g, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
			require.NoError(t, err)
			if mode == EndingModeExplosiveFinale {
				assert.Equal(t, model.PhaseShakeUp, g.Phase)
				return
			}
			h.assertWaitees("the last row's turn", model.RowStateSceneSetting, h.tg.Players[focus].ID)
		})
	}
}

// ── nothing else moves while a newcomer is due ───────────────────────────────

func TestLateArrival_EveryOtherMoveIsRefusedWhileOneIsDue(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	focus := h.focusPlayerIdx()
	h.jumpToRow(6)
	a := seedArrival(t, h, (focus+1)%3, 6, "Sir Oswin")
	peer := h.seedPeer(focus, "A Successor")
	table := "/api/tables/" + itoa(h.tg.Game.ID)
	notes := "A question for the archivists."
	refused := func(plan *dbgen.Plan) {
		t.Helper()
		calls := []struct {
			name, path string
			body       any
		}{
			{"scene", table + "/scenes", map[string]any{
				"situation": "The road ends.", "location_custom": "The gate",
				"time_elapsed": "moments", "present_peer_ids": []int64{},
			}},
			{"prepare", table + "/prepare-plan", PreparePlanRequest{
				PlanType: model.PlanSeekAnswers, PreparationNotes: &notes,
			}},
			{"refresh", table + "/refresh-assets", map[string]any{"asset_ids": []int64{}}},
			{"pass", table + "/pass-focus", nil},
		}
		if plan != nil {
			calls = append(calls, struct {
				name, path string
				body       any
			}{"resolve", h.resolvePath(plan.ID), nil})
		}
		for _, c := range calls {
			code, body := h.post(focus, c.path, c.body)
			assert.Equalf(t, http.StatusConflict, code, "%s: %v", c.name, body)
		}
		code, body := h.send(focus, http.MethodPut, "/api/assets/"+itoa(peer)+"/", "", `{"is_main_character":true}`)
		assert.Equalf(t, http.StatusConflict, code, "main character: %v", body)
		h.requireWaitsOn(a)
		assert.EqualValues(t, 6, h.currentRow())
	}

	refused(nil) // an empty row, where only the newcomer stands in the way
	plan := h.pendingPlanOnRow(focus, model.PlanSeekAnswers, 0)
	refused(&plan)
	h.requirePlanStatus(plan.ID, model.PlanPending)
}

// The shared row-advance gate holds the row by itself, and says so before the ending vote's
// check, which would open the vote.
func TestLateArrival_TheRowAdvanceGateHoldsAndOpensNoVote(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	h.jumpToRow(endgameVoteRow)
	seedArrival(t, h, 0, endgameVoteRow, "Sir Oswin")
	g, err := h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)

	assert.Contains(t, rowAdvanceBlockReason(ctx, h.q, h.manager, &g), "newcomer")

	g, err = h.q.GetGameByID(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	assert.False(t, g.EndingVoteOpen)
}

// ── the arrival ──────────────────────────────────────────────────────────────

func TestLateArrival_WhoReceivesTheNewcomer(t *testing.T) {
	cases := []struct {
		name string
		// keeper is who holds keep-assets on the introduction, counted from the preparer.
		keeper, recipient int
		marred            bool
	}{
		{name: "no demand", keeper: noKeeper, recipient: 0},
		{name: "the preparer keeps", keeper: 0, recipient: 0},
		{name: "a third player keeps", keeper: 2, recipient: 2},
		{name: "a demand that marred", keeper: 2, recipient: 0, marred: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			ctx := context.Background()
			a, prep := miDelayed(t, h, func(prep int, id int64) {
				if c.keeper == noKeeper {
					return
				}
				demand := h.seedMadeDemand((prep+c.keeper)%3, id,
					game.DemandOptionWinners{game.DemandOptionKeepAssets: h.tg.Players[(prep+c.keeper)%3].ID})
				if c.marred {
					marred := marOutcome
					require.NoError(
						t,
						h.q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: demand.ID, Result: &marred}),
					)
				}
			})
			h.requireWaitsOn(a)

			h.arrive(prep, a)

			peer := miAssetNamed(t, h, a.Name)
			require.NotNil(t, peer)
			assert.Equal(t, h.tg.Players[(prep+c.recipient)%3].ID, peer.OwnerID)
			assert.Equal(t, h.tg.Players[prep].ID, peer.CreatorID, "their player wrote them, whoever receives them")
			margs, err := h.q.ListMarginaliaByAsset(ctx, peer.ID)
			require.NoError(t, err)
			require.Len(t, margs, 1)
			assert.Equal(t, "road-worn but willing", margs[0].Text)
			after, err := h.q.GetLateArrival(ctx, a.ID)
			require.NoError(t, err)
			assert.Equal(t, &peer.ID, after.AssetID)
			assert.Equal(t, 1, h.count(`SELECT count(*) FROM scene_posts
				WHERE game_id = $1 AND system_code = $2 AND plan_id = $3 AND row_number = $4`,
				h.tg.Game.ID, arrivalArrivedCode, a.OriginPlanID, a.RowNumber))
		})
	}
}

// Only keep-assets follows the newcomer: whoever performs the introduction's steps, or
// receives its assets, has no say when they turn up.
func TestLateArrival_OnlyTheirPlayerWritesThem(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	a, prep := miDelayed(t, h, nil)
	h.seedMadeDemand((prep+1)%3, a.OriginPlanID, game.DemandOptionWinners{
		game.DemandOptionPerformSteps: h.tg.Players[(prep+1)%3].ID,
		game.DemandOptionKeepAssets:   h.tg.Players[(prep+2)%3].ID,
	})
	for _, idx := range []int{(prep + 1) % 3, (prep + 2) % 3} {
		code, body := h.post(idx, arrivePath(a.ID), lateArrivalBody())
		assert.Equalf(t, http.StatusForbidden, code, "%v", body)
	}
	for name, marginalia := range map[string]string{
		"blank": "  ", "over-long": strings.Repeat("a", maxMarginaliaLen+1),
	} {
		code, body := h.post(prep, arrivePath(a.ID), map[string]any{"marginalia": marginalia})
		assert.Equalf(t, http.StatusBadRequest, code, "%s: %v", name, body)
	}
	h.jumpToRow(a.RowNumber - 1)
	code, body := h.post(prep, arrivePath(a.ID), lateArrivalBody())
	assert.Equalf(t, http.StatusConflict, code, "before their row: %v", body)
	assert.Nil(t, miAssetNamed(t, h, a.Name))
}

func TestLateArrival_TwoTapsAtOnceArriveOnce(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		h.jumpToRow(6)
		a := seedArrival(t, h, 0, 6, "Sir Oswin")
		tap := func() (int, map[string]any) { return postConcurrently(h, 0, arrivePath(a.ID), lateArrivalBody()) }

		res := fireTogether(tap, tap)

		codes := []int{res[0].code, res[1].code}
		slices.Sort(codes)
		require.Equalf(t, []int{http.StatusCreated, http.StatusConflict}, codes, "round %d: %v", round, res)
		assert.Equalf(t, 1, h.count(`SELECT count(*) FROM assets WHERE game_id = $1 AND name = 'Sir Oswin'`,
			h.tg.Game.ID), "round %d", round)
		assert.Equalf(t, 1, systemPosts(t, h, arrivalArrivedCode), "round %d", round)
	}
}

// ── the profile list ─────────────────────────────────────────────────────────

func TestLateArrival_TitlesTheTableInTheProfileList(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	h.jumpToRow(6)
	seedArrival(t, h, 0, 6, "Sir Oswin")

	req := httptest.NewRequest(http.MethodGet, "/api/accounts/me/tables", nil)
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[1]})
	rec := httptest.NewRecorder()
	h.router.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), `"title_arrival":"Sir Oswin"`)
	assert.Contains(t, rec.Body.String(), fmt.Sprintf(`"waiting_on_player_ids":[%d]`, h.tg.Players[0].ID))
}

// ── the migration ────────────────────────────────────────────────────────────

// Migration 087 drops an unfinished old-style arrival and touches nothing else: not an
// introduction still going, not a plan whose saved state is not JSON, not an arrival that
// already happened. A demand aimed at a dropped one survives.
func TestMigration087_DropsUnfinishedOldArrivals(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	const compact = `{"make_introductions":{"peer_count":1,"delayed_arrival":true,"delayed_draft":{"id":"a","name":"A","creator_id":1}}}`
	seed := func(status model.PlanStatus, saved string) int64 {
		p := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[0],
			model.PlanMakeIntroductions, model.CategoryKnowledge, 9)
		_, err := h.pool.Exec(
			ctx,
			`UPDATE plans SET status = $1, resolution_data = $2 WHERE id = $3`,
			status,
			saved,
			p.ID,
		)
		require.NoError(t, err)
		return p.ID
	}
	dropped := []int64{
		seed(model.PlanPending, compact),
		seed(model.PlanResolving, strings.ReplaceAll(compact, ":", ": ")),
	}
	kept := map[int64]model.PlanStatus{
		seed(model.PlanResolved, compact):                                     model.PlanResolved,
		seed(model.PlanPending, `{"make_introductions":{"peer_count":2}}`):    model.PlanPending,
		seed(model.PlanPending, `{"make_introductions":{"delayed_arrival":t`): model.PlanPending,
		seed(model.PlanPending, ``):                                           model.PlanPending,
	}
	demand := h.seedMadeDemand(1, dropped[0], game.DemandOptionWinners{})

	tx, err := h.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	for _, file := range []string{"087_late_arrivals.down.sql", "087_late_arrivals.up.sql"} {
		sql, readErr := os.ReadFile("../db/migrations/" + file)
		require.NoError(t, readErr)
		_, err = tx.Exec(ctx, string(sql))
		require.NoError(t, err, file)
	}

	tq := h.q.WithTx(tx)
	for _, id := range dropped {
		p, getErr := tq.GetPlanByID(ctx, id)
		require.NoError(t, getErr)
		assert.Equal(t, model.PlanCancelled, p.Status)
		assert.Nil(t, p.RowNumber)
	}
	for id, status := range kept {
		p, getErr := tq.GetPlanByID(ctx, id)
		require.NoError(t, getErr)
		assert.Equal(t, status, p.Status)
		assert.NotNil(t, p.RowNumber)
	}
	_, err = tq.GetPlanByID(ctx, demand.ID)
	require.NoError(t, err, "a demand on a dropped arrival stays on the record")
}
