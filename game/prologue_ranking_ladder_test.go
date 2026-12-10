package game

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// st builds a standing: ranks of the suit, ANY ranks placed, how many of the suit's cards
// were made, and the earliest claim as (round, claim id).
func st(pid int64, natural, anys, makes int, round int16, claim int64) TrackStanding {
	return TrackStanding{
		PlayerID: pid, Natural: natural, Anys: anys, Makes: makes,
		Earliest: ClaimKey{Round: round, Claim: claim},
	}
}

// The case table is shared with the client's mirror of the ladder (refund.test.ts reads the
// same file), so the two cannot drift: change a case here and both suites see it.
func TestRankStandings(t *testing.T) {
	raw, err := os.ReadFile("testdata/ranking_ladder_cases.json")
	require.NoError(t, err)
	var cases []struct {
		Name      string `json:"name"`
		Standings []struct {
			PlayerID int64 `json:"player_id"`
			Natural  int   `json:"natural"`
			Anys     int   `json:"anys"`
			Makes    int   `json:"makes"`
			Round    int16 `json:"round"`
			Claim    int64 `json:"claim"`
		} `json:"standings"`
		Ranks []int64 `json:"ranks"`
	}
	require.NoError(t, json.Unmarshal(raw, &cases))
	require.NotEmpty(t, cases)
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			in := make([]TrackStanding, len(c.Standings))
			for i, s := range c.Standings {
				in[i] = st(s.PlayerID, s.Natural, s.Anys, s.Makes, s.Round, s.Claim)
			}
			assert.Equal(t, c.Ranks, RankStandings(in))
		})
	}
}

// The ladder is a list so the owner can reorder it by moving one line. Reordering it must
// change the result, or the list is not the whole story.
func TestTieLadder_ReorderingChangesTheResult(t *testing.T) {
	a := st(1, 2, 0, 0, 1, 1) // no makes, earliest claim
	b := st(2, 2, 0, 1, 3, 9) // a make, a late claim
	saved := tieLadder
	t.Cleanup(func() { tieLadder = saved })

	assert.Equal(t, []int64{2, 1}, RankStandings([]TrackStanding{a, b}), "makes before earliest claim")

	tieLadder = []func(a, b TrackStanding) int{saved[0], saved[2], saved[1]}
	assert.Equal(t, []int64{1, 2}, RankStandings([]TrackStanding{a, b}), "earliest claim before makes")
}

// tieLadderOrder pins the order the owner settled on 2026-12-10: ANYs lose, makes beat
// takes, earliest claim last. It probes each rung with a pair that only that rung
// separates, in the order of the list.
func TestTieLadder_Order(t *testing.T) {
	onlyAnys := [2]TrackStanding{st(1, 1, 0, 0, 1, 1), st(2, 1, 1, 0, 1, 1)}
	onlyMakes := [2]TrackStanding{st(1, 1, 0, 1, 1, 1), st(2, 1, 0, 0, 1, 1)}
	onlyClaim := [2]TrackStanding{st(1, 1, 0, 0, 1, 1), st(2, 1, 0, 0, 1, 2)}
	probes := [][2]TrackStanding{onlyAnys, onlyMakes, onlyClaim}
	assert.Len(t, tieLadder, len(probes))
	for i, p := range probes {
		assert.Negative(t, tieLadder[i](p[0], p[1]), "rung %d ranks player 1 higher", i+1)
		assert.Positive(t, tieLadder[i](p[1], p[0]))
		for j := range tieLadder {
			if j != i {
				assert.Zero(t, tieLadder[j](p[0], p[1]), "rung %d does not part the pair meant for rung %d", j+1, i+1)
			}
		}
	}
}

func TestClaimKey_Compare(t *testing.T) {
	assert.Negative(t, ClaimKey{1, 9}.Compare(ClaimKey{2, 1}))
	assert.Negative(t, ClaimKey{2, 1}.Compare(ClaimKey{2, 5}))
	same := ClaimKey{Round: 2, Claim: 5}
	assert.Zero(t, same.Compare(ClaimKey{Round: 2, Claim: 5}))
	assert.Negative(t, ClaimKey{}.Compare(ClaimKey{1, 1}), "a card with no claim recorded is earliest")
}
