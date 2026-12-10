package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"

	gamepkg "uneasy/game"
)

func TestIsDeclareableTrack(t *testing.T) {
	assert.True(t, isDeclareableTrack("power"))
	assert.True(t, isDeclareableTrack("knowledge"))
	assert.True(t, isDeclareableTrack("esteem"))
	assert.False(t, isDeclareableTrack(""))
	assert.False(t, isDeclareableTrack("bogus"))
}

// isDeclareStep is what decides whether the nobody-can-act check runs. The old
// place_set_asides steps are gone, so a game that somehow still reads one must not
// resolve as though a track were live.
func TestIsDeclareStep(t *testing.T) {
	assert.True(t, isDeclareStep(gamepkg.PrologueStepDeclarePower))
	assert.True(t, isDeclareStep(gamepkg.PrologueStepDeclareKnowledge))
	assert.True(t, isDeclareStep(gamepkg.PrologueStepDeclareEsteem))
	assert.False(t, isDeclareStep("place_set_asides_power"))
	assert.False(t, isDeclareStep("place_set_asides_esteem"))
	assert.False(t, isDeclareStep(gamepkg.PrologueStepClosing))
	assert.False(t, isDeclareStep(""))
}
