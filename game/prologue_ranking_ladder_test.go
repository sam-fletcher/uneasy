package game

import (
	"encoding/json"
	"os"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/model"
)

// st builds a standing: ranks of the suit held, ANY ranks declared on the track, how many
// of the suit's cards were takes, tile assets of the track's type, total assets, and the
// latest claim as (round, claim id).
func st(pid int64, natural, anys, takes, tile, total int, round int16, claim int64) TrackStanding {
	return TrackStanding{
		PlayerID: pid, Natural: natural, Anys: anys, Takes: takes, TileAssets: tile, TotalAssets: total,
		Latest: ClaimKey{Round: round, Claim: claim},
	}
}

// The case table is shared with the client's mirror of the ladder (refund.test.ts reads the
// same file), so the two cannot drift: change a case here and both suites see it. It has a
// case for every rung that ties the players on every rung above it and differs only on its
// own, a case for each rung where the loser is better on every rung below, and three players
// tied at zero.
func TestRankStandings(t *testing.T) {
	raw, err := os.ReadFile("testdata/ranking_ladder_cases.json")
	require.NoError(t, err)
	var cases []struct {
		Name      string `json:"name"`
		Standings []struct {
			PlayerID    int64 `json:"player_id"`
			Natural     int   `json:"natural"`
			Anys        int   `json:"anys"`
			Takes       int   `json:"takes"`
			TileAssets  int   `json:"tile_assets"`
			TotalAssets int   `json:"total_assets"`
			Round       int16 `json:"round"`
			Claim       int64 `json:"claim"`
		} `json:"standings"`
		Ranks []int64 `json:"ranks"`
	}
	require.NoError(t, json.Unmarshal(raw, &cases))
	require.NotEmpty(t, cases)
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			in := make([]TrackStanding, len(c.Standings))
			for i, s := range c.Standings {
				in[i] = st(s.PlayerID, s.Natural, s.Anys, s.Takes, s.TileAssets, s.TotalAssets, s.Round, s.Claim)
			}
			assert.Equal(t, c.Ranks, RankStandings(in))
			// The order never depends on the order the standings arrive in.
			slices.Reverse(in)
			assert.Equal(t, c.Ranks, RankStandings(in))
		})
	}
}

// The ladder is a list so the owner can reorder it by moving one line. Reordering it must
// change the result, or the list is not the whole story.
func TestTieLadder_ReorderingChangesTheResult(t *testing.T) {
	a := st(1, 2, 0, 1, 0, 4, 1, 1) // a take, an early finish
	b := st(2, 2, 0, 0, 0, 4, 3, 9) // no takes, a late finish
	saved := tieLadder
	t.Cleanup(func() { tieLadder = saved })

	assert.Equal(t, []int64{2, 1}, RankStandings([]TrackStanding{a, b}), "takes before the finish")

	reordered := slices.Clone(saved)
	reordered[1], reordered[4] = reordered[4], reordered[1]
	tieLadder = reordered
	assert.Equal(t, []int64{1, 2}, RankStandings([]TrackStanding{a, b}), "the finish before takes")
}

// TestTieLadder_Order pins the order the owner settled on 2026-12-10: ANY ranks lose, takes
// lose, tile assets win, fewer total assets win, the earlier finish wins. It probes each
// rung with a pair that only that rung separates, in the order of the list.
func TestTieLadder_Order(t *testing.T) {
	base := func() TrackStanding { return st(1, 2, 0, 0, 1, 4, 2, 10) }
	with := func(edit func(*TrackStanding)) TrackStanding {
		s := base()
		s.PlayerID = 2
		edit(&s)
		return s
	}
	probes := [][2]TrackStanding{
		{base(), with(func(s *TrackStanding) { s.Anys = 1 })},
		{base(), with(func(s *TrackStanding) { s.Takes = 1 })},
		{base(), with(func(s *TrackStanding) { s.TileAssets = 0 })},
		{base(), with(func(s *TrackStanding) { s.TotalAssets = 5 })},
		{base(), with(func(s *TrackStanding) { s.Latest = ClaimKey{Round: 2, Claim: 11} })},
	}
	require.Len(t, tieLadder, len(probes))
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

// StandingsForTrack reads each count from the facts the handler loads. One player holds a
// take, a make, an ANY heart and an ANY no-asset rank; the assets mix tile and card assets
// and a type the track does not rank.
func TestStandingsForTrack_ReadsEveryCount(t *testing.T) {
	facts := TrackFacts{
		PlayerIDs: []int64{1, 2},
		Cards: []PlayerCard{
			{PlayerID: 1, Suit: SuitClubs, ByTake: true, Claim: ClaimKey{2, 5}},
			{PlayerID: 1, Suit: SuitClubs, Claim: ClaimKey{1, 2}},
			{PlayerID: 1, Suit: SuitSpades, Claim: ClaimKey{3, 9}}, // another track's suit: not counted here
		},
		Assets: []AssetFact{
			{OwnerID: 1, Type: model.AssetHolding},                  // a tile's holding: counts on Power
			{OwnerID: 1, Type: model.AssetHolding, CardAsset: true}, // a card's holding: total only
			{OwnerID: 1, Type: model.AssetPeer},
			{OwnerID: 2, Type: model.AssetResource},
		},
		LastClaim: map[int64]ClaimKey{1: {3, 9}, 2: {3, 8}},
		AnyClaim:  map[int64]ClaimKey{7: {2, 6}, -4: {3, 7}},
	}
	committed := []CommittedHeart{
		{PlayerID: 1, Track: PrologueTrackPower, CardID: 7},
		{PlayerID: 1, Track: PrologueTrackPower, CardID: 4, Slot: true},
		{PlayerID: 1, Track: PrologueTrackKnowledge, CardID: 8}, // placed elsewhere: not counted on Power
	}
	got, err := StandingsForTrack(PrologueTrackPower, facts, committed)
	require.NoError(t, err)
	assert.Equal(t, TrackStanding{
		PlayerID: 1, Natural: 2, Anys: 2, Takes: 1, TileAssets: 1, TotalAssets: 3,
		Latest: ClaimKey{3, 7}, // the latest claim behind a rank counted on Power
	}, got[0])
	assert.Equal(t, TrackStanding{PlayerID: 2, TotalAssets: 1, Latest: ClaimKey{3, 8}}, got[1],
		"nothing on the track: their last claim of all")
}

func TestClaimKey_Compare(t *testing.T) {
	assert.Negative(t, ClaimKey{1, 9}.Compare(ClaimKey{2, 1}))
	assert.Negative(t, ClaimKey{2, 1}.Compare(ClaimKey{2, 5}))
	same := ClaimKey{Round: 2, Claim: 5}
	assert.Zero(t, same.Compare(ClaimKey{Round: 2, Claim: 5}))
	assert.Negative(t, ClaimKey{}.Compare(ClaimKey{1, 1}), "a card with no claim recorded is earliest")
}
