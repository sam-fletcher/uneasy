package handler

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
)

// The chat line for a claim that has slots with no asset: the owner's words (2026-12-24, "Points
// replace ANY: the screens"), the same for one slot or two with the points summed, no "wild" and
// no ANY held like a thing.
func TestPrologueSlotAnyBody(t *testing.T) {
	for _, points := range []int{8, 16, 24, 32} {
		body := prologueSlotAnyBody("alice", points)
		assert.Equal(t, fmt.Sprintf("alice gained no other asset, and %d on every track", points), body)
		assert.NotContains(t, body, "wild")
		assert.NotContains(t, body, "ANY")
	}
}
