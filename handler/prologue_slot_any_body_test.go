package handler

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// The chat line for a claim that has slots with no asset: the owner's wording for one slot
// (2026-12-10, "Points replace ANY: the screens"), no "wild" and no ANY held like a thing. The
// 3-point and two-slot shapes follow the same pattern, so the owner can see them in the PR.
func TestPrologueSlotAnyBody(t *testing.T) {
	assert.Equal(t, "alice gained no asset, and 11 on every track", prologueSlotAnyBody("alice", 1, 11))
	assert.Equal(t, "alice gained no asset, and 3 on every track", prologueSlotAnyBody("alice", 1, 3))
	assert.Equal(t, "alice gained no assets, and 22 on every track", prologueSlotAnyBody("alice", 2, 22))
	assert.Equal(t, "alice gained no assets, and 14 on every track", prologueSlotAnyBody("alice", 2, 14))
	for _, body := range []string{prologueSlotAnyBody("alice", 1, 11), prologueSlotAnyBody("alice", 2, 14)} {
		assert.NotContains(t, body, "wild")
		assert.NotContains(t, body, "ANY")
	}
}
