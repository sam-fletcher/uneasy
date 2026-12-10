package game

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// The cases below are mirrored in frontend/src/lib/prologue/choosing.test.ts (slotOutcome):
// the picker and the server must agree on every slot. The TypeScript table has one more case
// than this one: a card whose moved_round is null, which Go reads as no round recorded
// (round 0, an earlier round), so it is the "no round recorded" cases here. If you add a case, add it there too.
func TestClaimSlotOutcome(t *testing.T) {
	const me, other = int64(1), int64(2)
	cases := []struct {
		name  string
		held  *HeldCard
		round int
		want  SlotOutcome
	}{
		{"nobody holds it: make", nil, 1, SlotMake},
		{"nobody holds it, in round 3: make", nil, 3, SlotMake},
		{"another holds it from an earlier round: take", &HeldCard{HolderID: other, MovedRound: 1}, 2, SlotTake},
		{"another holds it from two rounds back: take", &HeldCard{HolderID: other, MovedRound: 1}, 3, SlotTake},
		{"another holds it, no round recorded (a parked game): take", &HeldCard{HolderID: other}, 2, SlotTake},
		{"another holds it, made this round: ANY", &HeldCard{HolderID: other, MovedRound: 2}, 2, SlotAny},
		{"another holds it, taken this round: ANY", &HeldCard{HolderID: other, MovedRound: 3}, 3, SlotAny},
		{"I hold it from an earlier round: ANY", &HeldCard{HolderID: me, MovedRound: 1}, 2, SlotAny},
		{"I hold it, made this round: ANY", &HeldCard{HolderID: me, MovedRound: 1}, 1, SlotAny},
		{"I hold it, no round recorded: ANY", &HeldCard{HolderID: me}, 2, SlotAny},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, ClaimSlotOutcome(c.held, me, c.round))
		})
	}
}
