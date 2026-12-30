//go:build integration

// handler/table_title_integration_test.go — what a table's title is built from,
// on the row state (the table page) and on GET /api/accounts/me/tables (the
// profile's row), which must say the same at every moment: title_step,
// plan_type, outer_plan_type and, in the other phases, the games row's own
// fields. The words are built client-side (frontend/src/lib/table/tableTitle.ts); the
// kind-by-kind choice is pinned without a database in table_title_test.go.

package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/gametest"
	"uneasy/hub"
	"uneasy/model"
)

// titleRow is the slice of a ListMyTables entry this file cares about. The
// pointers and the raw message tell "sent as null" from "not sent at all".
type titleRow struct {
	GameID              int64                      `json:"game_id"`
	Phase               string                     `json:"phase"`
	CurrentRow          int16                      `json:"current_row"`
	TitleStep           string                     `json:"title_step"`
	PlanType            *string                    `json:"plan_type"`
	OuterPlanType       *string                    `json:"outer_plan_type"`
	PrologueRound       int                        `json:"prologue_round"`
	PrologueRankingStep *string                    `json:"prologue_ranking_step"`
	ShakeUpCategory     *string                    `json:"shake_up_category"`
	Raw                 map[string]json.RawMessage `json:"-"`
}

// titleRowsFor calls ListMyTables as the account and returns its tables by game.
func titleRowsFor(t *testing.T, q *dbgen.Queries, store *db.Store, accountID int64) map[int64]titleRow {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/accounts/me/tables", nil)
	w := serveAs(t, q, accountID, ListMyTables(store, hub.NewManager()), req)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())

	var resp struct {
		Tables []json.RawMessage `json:"tables"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	out := make(map[int64]titleRow, len(resp.Tables))
	for _, raw := range resp.Tables {
		var row titleRow
		require.NoError(t, json.Unmarshal(raw, &row))
		require.NoError(t, json.Unmarshal(raw, &row.Raw))
		out[row.GameID] = row
	}
	return out
}

// requireTitle asserts the title's three fields on the row state and on the
// profile list, which are one answer. plan and outer are "" for none.
func requireTitle(
	t *testing.T,
	q *dbgen.Queries,
	store *db.Store,
	tg testGame,
	step model.TitleStep,
	plan, outer model.PlanType,
	why string,
) {
	t.Helper()
	rs, err := ComputeRowState(t.Context(), q, tg.Game.ID)
	require.NoError(t, err)
	require.Equalf(t, step, rs.TitleStep, "row state step (kind %s): %s", rs.Kind, why)
	requirePlanTypeIs(t, plan, rs.TitlePlanType)
	requirePlanTypeIs(t, outer, rs.TitleOuterPlanType)

	listed, ok := titleRowsFor(t, q, store, tg.Players[0].AccountID)[tg.Game.ID]
	require.True(t, ok, "the table must be listed")
	require.Equalf(t, string(step), listed.TitleStep, "profile list step: %s", why)
	for _, f := range []struct {
		want model.PlanType
		got  *string
	}{{plan, listed.PlanType}, {outer, listed.OuterPlanType}} {
		if f.want == "" {
			require.Nilf(t, f.got, "profile list: %s", why)
			continue
		}
		require.NotNilf(t, f.got, "profile list: %s", why)
		require.Equalf(t, string(f.want), *f.got, "profile list: %s", why)
	}
}

// TestListMyTablesTitleFields_EveryPhase walks one table through every state its
// title can name and checks what the profile list sends at each.
func TestListMyTablesTitleFields_EveryPhase(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := t.Context()

	tg := newTestGame(t, q, 2)
	game, viewer := tg.Game, tg.Players[0]
	row := func() titleRow {
		t.Helper()
		got, ok := titleRowsFor(t, q, store, viewer.AccountID)[game.ID]
		require.True(t, ok, "the table must be listed")
		return got
	}
	setPhase := func(p model.GamePhase) {
		t.Helper()
		require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: game.ID, Phase: p}))
	}
	setPrologueStep := func(step *string) {
		t.Helper()
		require.NoError(t, q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
			ID: game.ID, PrologueRankingStep: step,
		}))
	}

	t.Run("lobby sends the row, no plan and nothing else", func(t *testing.T) {
		setPhase(model.PhaseLobby)
		got := row()
		require.Equal(t, "lobby", got.Phase)
		require.Empty(t, got.TitleStep)
		require.Nil(t, got.PlanType)
		require.Nil(t, got.PrologueRankingStep)
		require.Nil(t, got.ShakeUpCategory)
		// Present as null, not absent: the client reads a missing field as undefined.
		for _, k := range []string{"plan_type", "outer_plan_type", "prologue_ranking_step", "shake_up_category"} {
			require.Contains(t, got.Raw, k)
			require.JSONEq(t, "null", string(got.Raw[k]))
		}
	})

	t.Run("prologue sends each step", func(t *testing.T) {
		setPhase(model.PhasePrologue)
		for _, step := range []*string{
			nil, // choosing
			new("declare_power"), new("declare_knowledge"), new("declare_esteem"),
			new("closing"),
		} {
			setPrologueStep(step)
			got := row()
			require.Equal(t, "prologue", got.Phase)
			require.Equal(t, step, got.PrologueRankingStep)
			require.Nil(t, got.PlanType, "a plan belongs to the Main Event")
		}
		setPrologueStep(nil)
	})

	t.Run("main event: a row with no plan", func(t *testing.T) {
		setPhase(model.PhaseMainEvent)
		require.NoError(t, q.SetCurrentRow(ctx, dbgen.SetCurrentRowParams{ID: game.ID, CurrentRow: 6}))
		got := row()
		require.Equal(t, "main_event", got.Phase)
		require.EqualValues(t, 6, got.CurrentRow)
		require.Nil(t, got.PlanType)
	})

	t.Run("main event: a row with no plan, at each step of its turn", func(t *testing.T) {
		require.NoError(t, q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: game.ID, FocusPlayerID: &viewer.ID}))
		requireTitle(t, q, store, tg, model.TitleStepScene, "", "", "the scene is being set")
		scene, err := q.CreateScene(ctx, dbgen.CreateSceneParams{
			GameID: game.ID, RowNumber: 6, FocusPlayerID: viewer.ID,
			LocationCustom: new("the long gallery"), TimeElapsed: new(model.TimeHours),
		})
		require.NoError(t, err)
		requireTitle(t, q, store, tg, model.TitleStepScene, "", "", "the scene is being played")
		require.NoError(t, q.EndScene(ctx, scene.ID))
		requireTitle(t, q, store, tg, model.TitleStepPrepare, "", "", "prepare a plan or refresh")
	})

	t.Run("main event: a pending plan, then resolving, then resolved", func(t *testing.T) {
		plan := createPlanOnRow(t, q, &game, &viewer, model.PlanSeekAnswers, model.CategoryKnowledge, 6)
		require.NoError(t, q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: plan.ID, Status: model.PlanResolving}))
		requireTitle(t, q, store, tg, model.TitleStepPlan, model.PlanSeekAnswers, "", "resolving")

		require.NoError(t, q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: plan.ID, Result: new("make")}))
		requireTitle(t, q, store, tg, model.TitleStepScene, "", "", "resolved, follow-scene owed")
	})

	t.Run("main event: a plan waiting to be started names itself", func(t *testing.T) {
		require.NoError(t, q.SetCurrentRow(ctx, dbgen.SetCurrentRowParams{ID: game.ID, CurrentRow: 7}))
		createPlanOnRow(t, q, &game, &viewer, model.PlanMakeWar, model.CategoryPower, 7)
		requireTitle(t, q, store, tg, model.TitleStepPlan, model.PlanMakeWar, "", "pending on the current row")
	})

	t.Run("main event: the ending vote", func(t *testing.T) {
		require.NoError(t, q.SetEndingVoteOpen(ctx, dbgen.SetEndingVoteOpenParams{ID: game.ID, EndingVoteOpen: true}))
		requireTitle(t, q, store, tg, model.TitleStepEndingVote, "", "", "the table is voting")
		require.NoError(t, q.SetEndingVoteOpen(ctx, dbgen.SetEndingVoteOpenParams{ID: game.ID, EndingVoteOpen: false}))
	})

	t.Run("shake-up sends its category and no plan", func(t *testing.T) {
		setPhase(model.PhaseShakeUp)
		require.NoError(t, q.SetShakeUpStep(ctx, dbgen.SetShakeUpStepParams{
			ID: game.ID, ShakeUpCategory: new("esteem"), ShakeUpStep: new(int16(1)),
		}))
		got := row()
		require.Equal(t, "shake_up", got.Phase)
		require.Equal(t, new("esteem"), got.ShakeUpCategory)
		require.Empty(t, got.TitleStep)
		require.Nil(t, got.PlanType, "the Main Event's plans are over")
	})

	t.Run("game over", func(t *testing.T) {
		setPhase(model.PhaseEnded)
		got := row()
		require.Equal(t, "ended", got.Phase)
		require.Nil(t, got.PlanType)
	})
}

// TestListMyTablesTitleFields_AcrossTables seats one account at three Main Event
// tables whose rows and plans differ, so a title wearing another table's plan is
// unmissable. The plans are read in one batch and redistributed by game id, the
// shape a single-table test cannot fail.
func TestListMyTablesTitleFields_AcrossTables(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := t.Context()

	tgA := newTestGame(t, q, 2, gametest.WithCurrentRow(6), gametest.WithPlan(gametest.SeedPlan{
		PreparerIdx: 0, PlanType: model.PlanSeekAnswers, Category: model.CategoryKnowledge, Row: 6,
	}))
	tgB := newTestGame(t, q, 2, gametest.WithCurrentRow(3), gametest.WithPlan(gametest.SeedPlan{
		PreparerIdx: 0, PlanType: model.PlanProposeDecree, Category: model.CategoryPower, Row: 3,
	}))
	tgC := newTestGame(t, q, 2, gametest.WithCurrentRow(9)) // no plan
	viewer := tgA.Players[0]

	for _, tg := range []testGame{tgB, tgC} {
		p, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
			GameID: tg.Game.ID, DisplayName: viewer.DisplayName, AccountID: viewer.AccountID,
		})
		require.NoError(t, err)
		// Without a main character the table would be waiting on one.
		_, err = q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID: tg.Game.ID, OwnerID: p.ID, CreatorID: p.ID,
			AssetType: model.AssetPeer, Name: "Main character", IsMainCharacter: true,
		})
		require.NoError(t, err)
	}
	// A plan on A's current row, but in another game: it must not leak into C.
	createPlanOnRow(t, q, &tgA.Game, &tgA.Players[1], model.PlanSpreadRumors, model.CategoryEsteem, 9)

	rows := titleRowsFor(t, q, store, viewer.AccountID)
	require.Len(t, rows, 3)

	a, b, c := rows[tgA.Game.ID], rows[tgB.Game.ID], rows[tgC.Game.ID]
	require.EqualValues(t, 6, a.CurrentRow)
	require.Equal(t, "seek_answers", *a.PlanType)
	require.EqualValues(t, 3, b.CurrentRow)
	require.Equal(t, "propose_decree", *b.PlanType)
	require.EqualValues(t, 9, c.CurrentRow)
	require.Nil(t, c.PlanType)
}

// TestTitle_FestivityDuel walks a duel accepted at a Host Festivity from before
// the challenge to the festivity going on again: the title names both only while
// the duel is being played, through its setup, stakes, bouts, roll and claim.
func TestTitle_FestivityDuel(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	challenger := (hostIdx + 1) % len(h.tg.Players)
	target := (hostIdx + 2) % len(h.tg.Players)
	festivity := func(why string) {
		t.Helper()
		requireTitle(t, h.q, h.store, h.tg, model.TitleStepPlan, model.PlanHostFestivity, "", why)
	}
	duel := func(why string) {
		t.Helper()
		requireTitle(t, h.q, h.store, h.tg,
			model.TitleStepPlan, model.PlanProposeDuel, model.PlanHostFestivity, why)
	}

	festivity("socializing")
	rollID := hfStartRoll(t, h, plan.ID, challenger)
	require.Equal(t, model.RowStateAwaitDiceRoll, h.rowState().Kind)
	festivity("a guest's roll is open")
	h.forceRoll(rollID, "make", 0)

	code, body := h.post(challenger, hfPath(plan.ID, "challenge-duel"),
		hfChallengeBody(h.tg.Players[target].ID))
	require.Equalf(t, http.StatusCreated, code, "challenge: %v", body)
	festivity("a challenge not yet answered")
	code, body = h.post(target, hfPath(plan.ID, "respond-challenge"), map[string]any{"accept": true})
	require.Equalf(t, http.StatusCreated, code, "accept: %v", body)
	duelID := int64(body["duel_plan_id"].(float64))
	duel("accepted")

	mine := h.seedPeer(challenger, "Challenger's stake")
	theirs := h.seedPeer(target, "Target's stake")
	for _, idx := range []int{challenger, target} {
		code, body = h.post(idx, duelRoute(duelID, "elect-champion"), map[string]any{"asset_id": nil})
		require.Equalf(t, http.StatusOK, code, "elect-champion: %v", body)
		duel("champions")
	}
	for idx, stake := range map[int]int64{challenger: mine, target: theirs} {
		code, body = h.post(idx, duelRoute(duelID, "select-stakes"), map[string]any{"asset_ids": []int64{stake}})
		require.Equalf(t, http.StatusOK, code, "select-stakes: %v", body)
		duel("stakes")
	}
	// The target's die is the higher, so they sweep the bouts: the roll is a mar
	// and the duel then waits on their claim.
	pinDuelDice(t, h, duelID, challenger, target, targetSweepsPrep, targetSweepsTarg)
	for range 20 {
		if _, err := h.q.GetDiceRollByPlanID(t.Context(), &duelID); err == nil {
			break
		}
		lead := idxOfPlayer(t, h, duelInitiative(t, h, duelID))
		other := challenger + target - lead
		code, body = h.post(lead, duelRoute(duelID, "bout-declare"), map[string]any{
			"stake_id":    firstUnresolvedStakeID(t, h, duelID, h.tg.Players[lead].ID),
			"declaration": "high",
		})
		require.Equalf(t, http.StatusOK, code, "bout-declare: %v", body)
		duel("a bout declared")
		code, body = h.post(other, duelRoute(duelID, "bout-respond"), map[string]any{
			"stake_id": firstUnresolvedStakeID(t, h, duelID, h.tg.Players[other].ID),
		})
		require.Equalf(t, http.StatusOK, code, "bout-respond: %v", body)
		duel("a bout answered")
	}
	roll, err := h.q.GetDiceRollByPlanID(t.Context(), &duelID)
	require.NoError(t, err, "the bouts end in the duel's roll")
	require.Equal(t, new("mar"), roll.Outcome)
	duel("rolled, the claim owed")

	code, body = h.post(target, duelRoute(duelID, "make-choice"),
		map[string]any{"result": "mar", "choices": []string{"spare"}})
	require.Equalf(t, http.StatusOK, code, "spare: %v", body)
	require.Equal(t, model.PlanResolved, mustPlan(t, h, duelID).Status)
	festivity("the duel is over")
}

// TestTitle_WarsCostAndSpoils walks a war's cost of battle: owed, voted on,
// paid with a surrender, the spoils taken, and then the replacement main
// character the war has left someone owing, which waits below both war gates.
func TestTitle_WarsCostAndSpoils(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, enemyIdx, warRow := seedActiveWar(t, h)
	prepID := h.tg.Players[prepIdx].ID
	_, marg := h.seedPeerWithMarginalia(prepIdx, "Sacrificed asset")
	h.jumpToRow(warRow + 1)
	war := func(kind model.RowStateKind, why string) {
		t.Helper()
		require.Equal(t, kind, h.rowState().Kind, why)
		requireTitle(t, h.q, h.store, h.tg, model.TitleStepWar, "", "", why)
	}

	war(model.RowStateAwaitBattleCost, "a cost is owed")
	code, body := h.post(prepIdx, warRoute(planID, "propose-peace"), map[string]any{"terms": "A truce."})
	require.Equalf(t, http.StatusOK, code, "propose-peace: %v", body)
	war(model.RowStateAwaitBattleCost, "a peace offer is voted on")
	code, body = h.post(enemyIdx, warRoute(planID, "vote-peace"), map[string]any{
		"proposal_id": int64(body["proposal_id"].(float64)), "accepted": false,
	})
	require.Equalf(t, http.StatusOK, code, "vote-peace: %v", body)
	war(model.RowStateAwaitBattleCost, "the offer refused")

	code, body = h.post(prepIdx, warRoute(planID, "pay-battle-cost"), map[string]any{
		"opponent_id": h.tg.Players[enemyIdx].ID, "choice": "break_asset",
		"marginalia_id": marg, "surrender": true,
	})
	require.Equalf(t, http.StatusOK, code, "surrender pay: %v", body)
	war(model.RowStateAwaitSurrenderClaim, "spoils are owed")

	code, body = h.post(enemyIdx, warRoute(planID, "take-surrender-asset"), map[string]any{
		"surrendered_id": prepID, "asset_id": h.mainCharacterID(prepIdx),
	})
	require.Equalf(t, http.StatusOK, code, "take the main character: %v", body)
	h.assertWaitees("a main character is owed", model.RowStateAwaitMainCharacterChoice, prepID)
	requireTitle(t, h.q, h.store, h.tg, model.TitleStepMainCharacter, "", "", "after the spoils")
}

// TestTitle_TwoPlansOnARow walks a row with two plans through the first plan's
// follow-scene turn: its scene and its prepare step come before the second plan
// (ComputeRowState's step 7 runs before "plan pending"), and only then does the
// title name the second.
func TestTitle_TwoPlansOnARow(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	store := db.NewStore(pool)
	ctx := t.Context()

	tg := newTestGame(t, q, 2, gametest.WithCurrentRow(6))
	game, first, second := tg.Game, tg.Players[0], tg.Players[1]
	require.NoError(t, q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: game.ID, FocusPlayerID: &first.ID}))

	planA := createPlanOnRow(t, q, &game, &first, model.PlanSeekAnswers, model.CategoryKnowledge, 6)
	planB := createPlanOnRow(t, q, &game, &second, model.PlanSpreadPropaganda, model.CategoryEsteem, 6)
	require.NoError(
		t,
		q.SetPlanRowAndOrder(ctx, dbgen.SetPlanRowAndOrderParams{ID: planB.ID, RowNumber: new(int16(6)), RowOrder: 1}),
	)
	require.NoError(t, q.SetPlanResult(ctx, dbgen.SetPlanResultParams{ID: planA.ID, Result: new("make")}))

	requireTitle(t, q, store, tg, model.TitleStepScene, "", "", "plan 1's follow-scene is owed")
	scene, err := q.CreateScene(ctx, dbgen.CreateSceneParams{
		GameID: game.ID, RowNumber: 6, FocusPlayerID: first.ID,
		LocationCustom: new("the long gallery"), TimeElapsed: new(model.TimeHours),
		ResolvedPlanID: &planA.ID,
	})
	require.NoError(t, err)
	requireTitle(t, q, store, tg, model.TitleStepScene, "", "", "the follow-scene is being played")
	require.NoError(t, q.EndScene(ctx, scene.ID))
	requireTitle(t, q, store, tg, model.TitleStepPrepare, "", "", "its setter still holds focus")
	require.NoError(t, q.SetFocusPlayer(ctx, dbgen.SetFocusPlayerParams{ID: game.ID, FocusPlayerID: &second.ID}))
	requireTitle(
		t,
		q,
		store,
		tg,
		model.TitleStepPlan,
		model.PlanSpreadPropaganda,
		"",
		"focus has passed: plan 2 is next",
	)
}

// TestTitle_APlansOwnSceneKeepsItsName: a Clandestinely Liaise opens a scene of
// its own for its whole resolution, which is inside the plan, so the title keeps
// the plan's name. When the liaison resolves, the follow-scene is the row's.
func TestTitle_APlansOwnSceneKeepsItsName(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m, redelayID := clDriveToRedelay(t, h)

	scene, _ := h.activeScene(0)
	require.NotNil(t, scene, "the fixture must have a plan-scene open mid-resolution")
	require.Equal(t, model.SceneKindPlan, scene.Kind)
	requireTitle(t, h.q, h.store, h.tg, model.TitleStepPlan, model.PlanClandestinelyLiaise, "", "mid-resolution")

	clSubmitReveal(t, h, redelayID, 0, 0)
	clSubmitReveal(t, h, redelayID, 1, 3)
	require.NotNil(t, m.plan)
	after, _ := h.activeScene(0)
	require.Nil(t, after, "the plan-scene closes when the liaison resolves")
	require.Equal(t, model.RowStateSceneSetting, h.rowState().Kind)
	requireTitle(t, h.q, h.store, h.tg, model.TitleStepScene, "", "", "the follow-scene")
}
