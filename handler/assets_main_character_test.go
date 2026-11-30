package handler

import (
	"testing"

	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// The swap window is an allowlist: exactly the three scene states are open, so
// a row state added later starts closed. Adding a state here is the owner's
// call (DECISIONS, "Out-of-turn actions").
func TestMainCharacterSwapOpen_IsTheSceneStatesOnly(t *testing.T) {
	require.ElementsMatch(t, []model.RowStateKind{
		model.RowStateSceneSetting,
		model.RowStateSceneActive,
		model.RowStatePostSceneAction,
	}, mainCharacterSwapOpenStates)
	require.False(t, mainCharacterSwapOpen(model.RowStatePlanResolving))
	require.False(t, mainCharacterSwapOpen(model.RowStateKind("a_state_added_later")))
}
