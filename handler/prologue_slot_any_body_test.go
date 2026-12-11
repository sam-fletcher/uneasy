package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// The chat line for a claim that has slots with no asset: the owner's wording for one slot
// (2026-12-10, "Points replace ANY: the screens"), no "wild" and no ANY held like a thing. The
// 8-point and two-slot shapes follow the same pattern, so the owner can see them in the PR.
func TestPrologueSlotAnyBody(t *testing.T) {
	assert.Equal(t, "alice gained no asset, and 16 on every track", prologueSlotAnyBody("alice", 1, 16))
	assert.Equal(t, "alice gained no asset, and 8 on every track", prologueSlotAnyBody("alice", 1, 8))
	assert.Equal(t, "alice gained no assets, and 32 on every track", prologueSlotAnyBody("alice", 2, 32))
	assert.Equal(t, "alice gained no assets, and 24 on every track", prologueSlotAnyBody("alice", 2, 24))
	for _, body := range []string{prologueSlotAnyBody("alice", 1, 16), prologueSlotAnyBody("alice", 2, 24)} {
		assert.NotContains(t, body, "wild")
		assert.NotContains(t, body, "ANY")
	}
}
