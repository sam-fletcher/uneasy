package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// The chat line for a claim that gains ranks with no asset: the owner's wording
// (2026-12-10), with no "wild" and no "an ANY" held like a thing.
func TestPrologueSlotAnyBody(t *testing.T) {
	assert.Equal(t, "alice gained a rank on ANY track, with no asset", prologueSlotAnyBody("alice", 1))
	assert.Equal(t, "alice gained 2 ranks on ANY track, with no assets", prologueSlotAnyBody("alice", 2))
	for _, n := range []int{1, 2} {
		body := prologueSlotAnyBody("alice", n)
		assert.NotContains(t, body, "wild")
		assert.NotContains(t, body, "an ANY")
	}
}
