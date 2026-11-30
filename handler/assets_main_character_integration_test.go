//go:build integration

// handler/assets_main_character_integration_test.go — the window in which a
// player may replace their main character, and the demote the route refuses
// (RULINGS, Assets and main characters; DECISIONS, "Out-of-turn actions").

package handler

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// mcSwapFixture gives player 0 a main character with the given notes and a
// spare peer to promote, and returns both.
func (h *assetHarness) mcSwapFixture(notes ...string) (mc, spare dbgen.Asset) {
	h.t.Helper()
	ctx := context.Background()
	owner := h.tg.Players[0]
	mc, err := h.q.GetMainCharacterByOwner(ctx, dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: owner.ID,
	})
	require.NoError(h.t, err)
	for i, n := range notes {
		_, err := h.q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
			AssetID: mc.ID, Position: int16(i + 1), Text: n,
		})
		require.NoError(h.t, err)
	}
	spare, err = h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: owner.ID, CreatorID: owner.ID,
		AssetType: model.AssetPeer, Name: "Lady Wenna",
	})
	require.NoError(h.t, err)
	return mc, spare
}

// requireRowState fails unless the table is in the given row state, and its
// row state carries the matching answer about the swap window. The tests below
// assert it first so they can't pass for the wrong reason: a refusal test that
// never reached a closed state, or a swap test that was never in a scene.
func (h *assetHarness) requireRowState(kind model.RowStateKind, swapOpen bool) {
	h.t.Helper()
	rs, err := ComputeRowState(context.Background(), h.q, h.tg.Game.ID)
	require.NoError(h.t, err)
	require.Equal(h.t, kind, rs.Kind)
	require.Equal(h.t, swapOpen, rs.MainCharacterSwapOpen)
}

func (h *assetHarness) requireMainCharacter(wantID int64) {
	h.t.Helper()
	mc, err := h.q.GetMainCharacterByOwner(context.Background(), dbgen.GetMainCharacterByOwnerParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
	})
	require.NoError(h.t, err)
	require.Equal(h.t, wantID, mc.ID)
}

// A swap in a scene works, and tearing the last note destroys the old one.
func TestMainCharacterSwap_OpenInAScene(t *testing.T) {
	h := newAssetHarness(t, 2)
	ctx := context.Background()
	mc, spare := h.mcSwapFixture("loyal, for now", "tired")
	h.requireRowState(model.RowStateSceneSetting, true)

	code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
		map[string]any{"is_main_character": true, "tear_position": 2})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	h.requireMainCharacter(spare.ID)

	old, err := h.q.GetAssetByID(ctx, mc.ID)
	require.NoError(t, err)
	require.False(t, old.IsDestroyed, "one note was torn and one is left")
	require.False(t, old.IsMainCharacter)
}

func TestMainCharacterSwap_LastNoteDestroysTheOldOne(t *testing.T) {
	h := newAssetHarness(t, 2)
	mc, spare := h.mcSwapFixture("loyal, for now")
	h.requireRowState(model.RowStateSceneSetting, true)

	code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
		map[string]any{"is_main_character": true, "tear_position": 1})
	require.Equalf(t, http.StatusOK, code, "%v", body)

	old, err := h.q.GetAssetByID(context.Background(), mc.ID)
	require.NoError(t, err)
	require.True(t, old.IsDestroyed)
	h.requireMainCharacter(spare.ID)
}

// Outside the window the route refuses with the one line the retinue shows,
// and nothing changes: no tear, no new main character. Each closed state is a
// case; the allowlist is what keeps a state added later closed.
func TestMainCharacterSwap_RefusedOutsideTheWindow(t *testing.T) {
	cases := []struct {
		name  string
		want  model.RowStateKind
		setup func(h *assetHarness)
	}{
		{"a plan resolving", model.RowStatePlanResolving, func(h *assetHarness) {
			p := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
				model.PlanProposeDecree, model.CategoryEsteem, h.tg.Game.CurrentRow)
			require.NoError(t, h.q.SetPlanStatus(context.Background(), dbgen.SetPlanStatusParams{
				ID: p.ID, Status: model.PlanResolving,
			}))
		}},
		{"a plan queued to resolve", model.RowStatePlanPending, func(h *assetHarness) {
			createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
				model.PlanProposeDecree, model.CategoryEsteem, h.tg.Game.CurrentRow)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newAssetHarness(t, 2)
			mc, spare := h.mcSwapFixture("loyal, for now", "tired")
			tc.setup(h)
			h.requireRowState(tc.want, false)

			code, body := h.do("PUT", 0, assetPath(spare.ID, "/"),
				map[string]any{"is_main_character": true, "tear_position": 1})
			require.Equalf(t, http.StatusConflict, code, "%v", body)
			require.Equal(t, mainCharacterSwapClosedMessage, body["error"])

			h.requireMainCharacter(mc.ID)
			margs, err := h.q.ListMarginaliaByAsset(context.Background(), mc.ID)
			require.NoError(t, err)
			for _, m := range margs {
				require.False(t, m.IsTorn, "a refused swap tears nothing")
			}
		})
	}
}

// "Stop being my main character" left a player with none, and the replacement
// gate then let them pick any peer with no tear.
func TestMainCharacterSwap_DemoteRefused(t *testing.T) {
	h := newAssetHarness(t, 2)
	mc, _ := h.mcSwapFixture("loyal, for now")
	h.requireRowState(model.RowStateSceneSetting, true) // open, so the 400 is the demote refusal and not the gate

	code, body := h.do("PUT", 0, assetPath(mc.ID, "/"), map[string]any{"is_main_character": false})
	require.Equalf(t, http.StatusBadRequest, code, "%v", body)
	h.requireMainCharacter(mc.ID)
}

// The forced replacement is a separate gate: a player who lost their main
// character picks a peer through the same route, whatever the row state, with
// no old main character to tear.
func TestMainCharacterSwap_ForcedReplacementStillWorks(t *testing.T) {
	h := newAssetHarness(t, 2)
	ctx := context.Background()
	mc, spare := h.mcSwapFixture("loyal, for now")
	code, _ := h.takeAsset(1, mc.ID)
	require.Equal(t, http.StatusOK, code)

	// A plan resolving would close the window for anyone holding a main character.
	p := createPlanOnRow(t, h.q, &h.tg.Game, &h.tg.Players[1],
		model.PlanProposeDecree, model.CategoryEsteem, h.tg.Game.CurrentRow)
	require.NoError(t, h.q.SetPlanStatus(ctx, dbgen.SetPlanStatusParams{ID: p.ID, Status: model.PlanResolving}))
	h.requireRowState(model.RowStatePlanResolving, false)

	code, body := h.do("PUT", 0, assetPath(spare.ID, "/"), map[string]any{"is_main_character": true})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	h.requireMainCharacter(spare.ID)
}
