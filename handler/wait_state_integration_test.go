//go:build integration

package handler

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/model"
)

// createLobbyPlayer creates a fresh account + player in a brand-new (still
// phase=lobby, per the games.phase column default) game, without going
// through seedBase — used for the below-minimum-players case newTestGame
// can't build (it requires n>=2).
func createLobbyPlayer(t *testing.T, q *dbgen.Queries) (dbgen.Game, dbgen.Player) {
	t.Helper()
	ctx := context.Background()
	code, err := db.GenerateJoinCode()
	require.NoError(t, err)
	game, err := q.CreateGame(ctx, code)
	require.NoError(t, err)
	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username: "solo-" + randSuffix(), PasswordHash: "x",
	})
	require.NoError(t, err)
	player, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
		GameID: game.ID, DisplayName: acct.Username, AccountID: acct.ID, IsFacilitator: true,
	})
	require.NoError(t, err)
	return game, player
}

// TestComputeWaitState_Lobby_BelowMinimum: a single-player lobby has no one
// else to wait on, so nobody is named — even though that lone player is the
// facilitator.
func TestComputeWaitState_Lobby_BelowMinimum(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	game, _ := createLobbyPlayer(t, q)
	ctx := context.Background()

	ws, err := ComputeWaitState(ctx, q, game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindNobody, ws.Kind)
	assert.Empty(t, ws.ActingPlayerIDs)
}

// TestComputeWaitState_Lobby_Facilitator: once the lobby has its minimum two
// players, the facilitator (players[0], per seedBase) is named.
func TestComputeWaitState_Lobby_Facilitator(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: tg.Game.ID, Phase: model.PhaseLobby,
	}))

	ws, err := ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindLobbyFacilitator, ws.Kind)
	assert.Equal(t, []int64{tg.Players[0].ID}, ws.ActingPlayerIDs)
}

// TestComputeWaitState_Ended: nobody is ever named once the game has ended.
func TestComputeWaitState_Ended(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: tg.Game.ID, Phase: model.PhaseEnded,
	}))

	ws, err := ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindNobody, ws.Kind)
	assert.Empty(t, ws.ActingPlayerIDs)
}

// TestComputeWaitState_MainEvent_DelegatesToRowState: for main_event,
// ComputeWaitState must carry ComputeRowState's kind and acting-player set
// verbatim — proving it truly delegates rather than reimplementing.
func TestComputeWaitState_MainEvent_DelegatesToRowState(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()

	// Default freshly-seeded board: scene_setting, focus player named.
	rs, err := ComputeRowState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	ws, err := ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitStateKind(rs.Kind), ws.Kind)
	assert.Equal(t, rs.ActingPlayerIDs, ws.ActingPlayerIDs)
	assert.Equal(t, model.RowStateSceneSetting, rs.Kind)

	// A pending plan on the current row: plan_pending, preparer named.
	plan := createPlanOnRow(t, q, &tg.Game, &tg.Players[1],
		model.PlanProposeDecree, model.CategoryEsteem, tg.Game.CurrentRow)
	rs, err = ComputeRowState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	ws, err = ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitStateKind(rs.Kind), ws.Kind)
	assert.Equal(t, rs.ActingPlayerIDs, ws.ActingPlayerIDs)
	assert.Equal(t, model.RowStatePlanPending, rs.Kind)
	_ = plan
}

// TestComputeWaitState_Prologue_Choosing: with no ranking step set yet (the
// choosing sub-phase), everyone with no claim yet in the open round is named,
// in join order, so a fresh game blocks on both players at once. A player who
// has claimed drops out until the round ends, and the round turning over
// names everyone again.
func TestComputeWaitState_Prologue_Choosing(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: tg.Game.ID, Phase: model.PhasePrologue,
	}))

	round := 0
	waitees := func() []int64 {
		ws, err := ComputeWaitState(ctx, q, tg.Game.ID)
		require.NoError(t, err)
		assert.Equal(t, model.WaitKindPrologueChoosing, ws.Kind)
		round = ws.PrologueRound
		return ws.ActingPlayerIDs
	}
	claim := func(player int, turn int16, tile string) {
		_, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
			GameID: tg.Game.ID, PlayerID: tg.Players[player].ID, TurnNumber: turn,
			SheetType: "titles", TileID: tile,
		})
		require.NoError(t, err)
	}

	assert.Equal(t, []int64{tg.Players[0].ID, tg.Players[1].ID}, waitees(),
		"round 1, nobody has claimed: both are owed")
	assert.Equal(t, 1, round, "the wait state names the open round for the table's title")

	claim(0, 1, "choice-a")
	assert.Equal(t, []int64{tg.Players[1].ID}, waitees(),
		"players[0] has claimed in round 1 and waits for it to end")

	claim(1, 1, "choice-b")
	assert.Equal(t, []int64{tg.Players[0].ID, tg.Players[1].ID}, waitees(),
		"round 1 is over: round 2 is open to both")
	assert.Equal(t, 2, round)

	for turn := int16(2); turn <= prologueRounds; turn++ {
		claim(0, turn, "choice-a"+string(rune('0'+turn)))
		claim(1, turn, "choice-b"+string(rune('0'+turn)))
	}
	assert.Empty(t, waitees(), "everyone has claimed in all three rounds: nobody is owed")
	assert.Zero(t, round, "and no round is open")
}

// TestComputeWaitState_Prologue_Declare: every player who hasn't yet marked
// themselves done spending hearts on the track is named; once all have, no
// one is (the transient beat right before the track auto-resolves).
func TestComputeWaitState_Prologue_Declare(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: tg.Game.ID, Phase: model.PhasePrologue,
	}))
	step := gamepkg.PrologueStepDeclarePower
	require.NoError(t, q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
		ID: tg.Game.ID, PrologueRankingStep: &step,
	}))
	// Both hold an ANY rank to place, so both are waited for.
	dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "H", "K")
	dealCard(t, q, tg.Game.ID, tg.Players[1].ID, "H", "Q")

	ws, err := ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindPrologueDeclare, ws.Kind)
	assert.ElementsMatch(t, []int64{tg.Players[0].ID, tg.Players[1].ID}, ws.ActingPlayerIDs,
		"nobody has marked done yet → both owe it")

	require.NoError(t, q.SetTrackDone(ctx, dbgen.SetTrackDoneParams{
		GameID: tg.Game.ID, PlayerID: tg.Players[0].ID, Track: gamepkg.PrologueTrackPower, Done: true,
	}))
	ws, err = ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, []int64{tg.Players[1].ID}, ws.ActingPlayerIDs)

	require.NoError(t, q.SetTrackDone(ctx, dbgen.SetTrackDoneParams{
		GameID: tg.Game.ID, PlayerID: tg.Players[1].ID, Track: gamepkg.PrologueTrackPower, Done: true,
	}))
	ws, err = ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Empty(t, ws.ActingPlayerIDs, "both done → no one left to wait on")
}

// A declare step waits only for a player with an ANY rank they could still place: a heart, or a
// rank that came with no asset. A player with none (or whose every rank is locked into an earlier
// track) is not a waitee: the server does not wait for them, so the table must not show them as
// owing a tap they have no button for, nor ping them to make it.
func TestComputeWaitState_Prologue_DeclareNamesOnlyThoseWhoCanPlace(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 4)
	ctx := context.Background()
	parkAtRankingStep(t, q, tg.Game.ID, gamepkg.PrologueStepDeclareKnowledge)
	// p0 holds a heart; p1 a no-asset rank; p2 a heart already locked into the settled Power track;
	// p3 nothing.
	dealCard(t, q, tg.Game.ID, tg.Players[0].ID, "H", "K")
	_, err := q.InsertPrologueSlotAny(ctx, dbgen.InsertPrologueSlotAnyParams{
		GameID: tg.Game.ID, PlayerID: tg.Players[1].ID, Round: 2, SheetType: gamepkg.PrologueSheetHailingFrom,
		TileID: "capital", CardSuit: "D", CardValue: "K",
	})
	require.NoError(t, err)
	locked := dealCard(t, q, tg.Game.ID, tg.Players[2].ID, "H", "Q")
	require.NoError(t, q.CommitHeart(ctx, dbgen.CommitHeartParams{
		GameID: tg.Game.ID, PlayerID: tg.Players[2].ID, CardID: locked.ID, Track: gamepkg.PrologueTrackPower,
	}))

	ws, err := ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindPrologueDeclare, ws.Kind)
	assert.ElementsMatch(t, []int64{tg.Players[0].ID, tg.Players[1].ID}, ws.ActingPlayerIDs,
		"the heart and the no-asset rank are waited for; the locked one and the empty hand are not")
}

// TestComputeWaitState_Prologue_Closing: every player who hasn't marked
// themselves ready for the closing step is named.
func TestComputeWaitState_Prologue_Closing(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 2)
	ctx := context.Background()
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: tg.Game.ID, Phase: model.PhasePrologue,
	}))
	step := gamepkg.PrologueStepClosing
	require.NoError(t, q.SetPrologueRankingStep(ctx, dbgen.SetPrologueRankingStepParams{
		ID: tg.Game.ID, PrologueRankingStep: &step,
	}))

	ws, err := ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindPrologueClosing, ws.Kind)
	assert.ElementsMatch(t, []int64{tg.Players[0].ID, tg.Players[1].ID}, ws.ActingPlayerIDs)

	require.NoError(t, q.SetClosingReady(ctx, dbgen.SetClosingReadyParams{
		GameID: tg.Game.ID, PlayerID: tg.Players[0].ID, Ready: true,
	}))

	ws, err = ComputeWaitState(ctx, q, tg.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, []int64{tg.Players[1].ID}, ws.ActingPlayerIDs)
}

// TestComputeWaitState_ShakeUp_Rolling: step 1 names the open roll's actor.
// seedRankings' default esteem order gives players[0] rank 2 and players[1]
// rank 4 (n=2 → open ranks 2,4, dummies 1,3,5); reverse-rank turn order
// (lowest status first) is therefore [players[1], players[0]], so
// SeedShakeUp's seeded first roll belongs to players[1].
func TestComputeWaitState_ShakeUp_Rolling(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	usernames := []string{"su1-" + randSuffix(), "su2-" + randSuffix()}
	seeded, err := gametest.SeedShakeUp(context.Background(), q, usernames)
	require.NoError(t, err)
	ctx := context.Background()

	ws, err := ComputeWaitState(ctx, q, seeded.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindShakeUpRolling, ws.Kind)
	assert.Equal(t, []int64{seeded.Players[1].ID}, ws.ActingPlayerIDs)
}

// TestComputeWaitState_ShakeUp_Spending_NoOpenSpend: with tokens granted but
// no spend announced yet, whoever's turn it is to announce is named — the
// same reverse-rank order as step 1.
func TestComputeWaitState_ShakeUp_Spending_NoOpenSpend(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	usernames := []string{"su1-" + randSuffix(), "su2-" + randSuffix()}
	seeded, err := gametest.SeedShakeUp(context.Background(), q, usernames,
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(3))
	require.NoError(t, err)
	ctx := context.Background()

	ws, err := ComputeWaitState(ctx, q, seeded.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindShakeUpSpending, ws.Kind)
	assert.Equal(t, []int64{seeded.Players[1].ID}, ws.ActingPlayerIDs)
}

// TestComputeWaitState_ShakeUp_Spending_OpenSpend: once a spend is announced,
// the pending reactor (the non-spender, still holding tokens) is named
// instead of the spender; once they pass, the wait shifts to the spender's
// commit.
func TestComputeWaitState_ShakeUp_Spending_OpenSpend(t *testing.T) {
	pool := openTestDB(t)
	q := dbgen.New(pool)
	usernames := []string{"su1-" + randSuffix(), "su2-" + randSuffix()}
	seeded, err := gametest.SeedShakeUp(context.Background(), q, usernames,
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(3))
	require.NoError(t, err)
	ctx := context.Background()

	spender := seeded.Players[1] // currentShakeUpActor's first pick, per the rolling-step order above
	spend, err := q.CreateShakeUpSpend(ctx, dbgen.CreateShakeUpSpendParams{
		GameID: seeded.Game.ID, PlayerID: spender.ID,
		Category: gamepkg.ShakeUpCategoryEsteem, OptionKey: gamepkg.ShakeUpOptBumpKnowledge, BaseCost: 1,
	})
	require.NoError(t, err)

	ws, err := ComputeWaitState(ctx, q, seeded.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, model.WaitKindShakeUpSpending, ws.Kind)
	assert.Equal(t, []int64{seeded.Players[0].ID}, ws.ActingPlayerIDs,
		"the other token-holder hasn't picked yet")

	_, err = q.CreateShakeUpPick(ctx, dbgen.CreateShakeUpPickParams{
		SpendID: spend.ID, Round: spend.Round, PlayerID: seeded.Players[0].ID, Move: 0,
	})
	require.NoError(t, err)

	ws, err = ComputeWaitState(ctx, q, seeded.Game.ID)
	require.NoError(t, err)
	assert.Equal(t, []int64{spender.ID}, ws.ActingPlayerIDs,
		"every reactor has picked → the spender must commit")
}
