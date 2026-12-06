package handler

// Pure (no-DB) unit test for the labels the Clandestinely Liaise advance log uses
// for each phase it moves a meeting on to.

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestLiaisePhaseLabel(t *testing.T) {
	// The last phase follows its step heading ("the parting"), not the book's
	// question: owner ruling 2026-12-05, after the heading ruling of 2026-12-03.
	assert.Equal(t, "Secrets We Keep", liaisePhaseLabel(LiaiseSecretsWeKeep))
	assert.Equal(t, "Things We Share", liaisePhaseLabel(LiaiseThingsWeShare))
	assert.Equal(t, "the parting", liaisePhaseLabel(LiaiseWhenWillISeeYouAgain))
}
