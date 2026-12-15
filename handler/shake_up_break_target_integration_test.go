//go:build integration

// handler/shake_up_break_target_integration_test.go — a break announced on a target its commit
// would refuse is refused at the announce. At the base cost a spend can only be committed, so a
// spend whose commit always refuses (the wrong asset type, another game's asset, a destroyed one)
// would hold the game's single open spend for good, and a crafted request could stick a table.
package handler

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/model"
)

func TestShakeUpBreakAnnounce_RefusesATargetItsCommitWouldRefuse(t *testing.T) {
	h := newShakeUpSpendHarness(t, 2,
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(5))
	ctx := context.Background()
	// "Break an artifact" is a Power option: the board starts on Esteem.
	power, spending := gamepkg.ShakeUpCategoryPower, gamepkg.ShakeUpStepSpending
	require.NoError(t, h.q.SetShakeUpStep(ctx, dbgen.SetShakeUpStepParams{
		ID: h.gameID(), ShakeUpCategory: &power, ShakeUpStep: &spending,
	}))
	idx := h.currentActorIdx(t)
	owner := h.seeded.Players[1-idx]

	newAsset := func(t *testing.T, kind model.AssetType, name string) dbgen.Asset {
		a, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID: h.gameID(), OwnerID: owner.ID, CreatorID: owner.ID, AssetType: kind, Name: name,
		})
		require.NoError(t, err)
		return a
	}
	announce := func(asset dbgen.Asset) (int, map[string]any) {
		return h.do(t, idx, "POST", fmt.Sprintf("/api/tables/%d/shake-up/spend", h.gameID()), map[string]any{
			"option_key": gamepkg.ShakeUpOptBreakArtifact, "target_asset_id": asset.ID,
		})
	}
	noOpenSpend := func(t *testing.T) {
		t.Helper()
		assert.Nil(t, h.snapshot(t, idx)["open_spend"], "a refused announce opens nothing")
	}

	t.Run("an asset of another type", func(t *testing.T) {
		status, body := announce(newAsset(t, model.AssetPeer, "a peer, not an artifact"))
		assert.Equal(t, http.StatusBadRequest, status, body)
		assert.Contains(t, body["error"], "target must be a artifact asset")
		noOpenSpend(t)
	})
	t.Run("another game's asset", func(t *testing.T) {
		other := newShakeUpGame(t, h.q, 2)
		theirs, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
			GameID: other.Game.ID, OwnerID: other.Players[0].ID, CreatorID: other.Players[0].ID,
			AssetType: model.AssetArtifact, Name: "an artifact elsewhere",
		})
		require.NoError(t, err)
		status, body := announce(theirs)
		assert.Equal(t, http.StatusBadRequest, status, body)
		assert.Contains(t, body["error"], "another game")
		noOpenSpend(t)
	})
	t.Run("a destroyed asset", func(t *testing.T) {
		gone := newAsset(t, model.AssetArtifact, "a ruined artifact")
		require.NoError(t, h.q.DestroyAsset(ctx, gone.ID))
		status, body := announce(gone)
		assert.Equal(t, http.StatusConflict, status, body)
		assert.Contains(t, body["error"], "destroyed")
		noOpenSpend(t)
	})
	t.Run("an artifact of this game is still announced", func(t *testing.T) {
		good := newAsset(t, model.AssetArtifact, "a fine artifact")
		status, body := announce(good)
		require.Equal(t, http.StatusOK, status, body)
		assert.NotNil(t, h.snapshot(t, idx)["open_spend"])
	})
}
