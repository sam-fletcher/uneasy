package game

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The case table is shared with the client's copy of the slot rule (choosing.test.ts reads the
// same file), so the picker and the server cannot drift apart: change a case here and both
// suites see it. A card whose moved_round is null reads here as no round recorded (round 0).
func TestClaimSlotOutcome(t *testing.T) {
	raw, err := os.ReadFile("testdata/slot_outcome_cases.json")
	require.NoError(t, err)
	var cases []struct {
		Name      string `json:"name"`
		ClaimerID int64  `json:"claimer_id"`
		Held      *struct {
			HolderID   int64 `json:"holder_id"`
			MovedRound int   `json:"moved_round"`
		} `json:"held"`
		Round int    `json:"round"`
		Want  string `json:"want"`
	}
	// Strict: a misspelled field (say "moved_rnd") must fail, not decode as 0.
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	require.NoError(t, dec.Decode(&cases))
	require.NotEmpty(t, cases)
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			var held *HeldCard
			if c.Held != nil {
				held = &HeldCard{HolderID: c.Held.HolderID, MovedRound: c.Held.MovedRound}
			}
			assert.Equal(t, SlotOutcome(c.Want), ClaimSlotOutcome(held, c.ClaimerID, c.Round))
		})
	}
}

// A slot with no asset is recorded as "moved" when its card moved this round and "held" when the claimer
// already held it (RULINGS, "Points replace the ANY bidding"); the values file prices each kind.
func TestSlotAnyKind(t *testing.T) {
	assert.Equal(t, SlotKindMoved, SlotAnyKind(&HeldCard{HolderID: 2, MovedRound: 1}, 1))
	assert.Equal(t, SlotKindHeld, SlotAnyKind(&HeldCard{HolderID: 1, MovedRound: 1}, 1))
}

func TestValidPeerTrack(t *testing.T) {
	for _, ok := range []string{"power", "knowledge", "esteem"} {
		assert.True(t, ValidPeerTrack(ok), ok)
	}
	for _, bad := range []string{"", "Power", "wealth", "any"} {
		assert.False(t, ValidPeerTrack(bad), bad)
	}
}
