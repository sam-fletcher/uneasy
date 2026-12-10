package game

// prologue_ranking_ladder.go — how one track's ranking is decided, including every
// tie. A house rule that replaces the book's weighted cards and its step 6, where the
// top player orders the players with nothing on a track (DECISIONS, "Simultaneous
// Prologue rounds"; the owner settled the ladder's order on 2026-12-10).
//
// A card is a name, never a rank, so a track is ranked by how many ranks a player has
// on it: the cards of the track's suit they hold, plus the ANY ranks they placed on it
// (a heart card, or a rank that came with no asset). More ranks sit higher. Players level
// on that count, and players with none at all (who are simply tied at zero), run down the
// ladder in order:
//
//  1. ANYs lose ties: fewer ANY ranks placed on the track ranks higher.
//  2. Makes beat takes: more of the track's cards made rather than taken ranks higher.
//  3. Earliest claim decides, and always does: the claim (round, then time) that
//     brought the player their earliest rank on the track ranks higher.
//
// The ladder is not explained in the main UI (the owner: it would be awkward to track at
// a physical table), so nothing on screen names a rung. It is a list of comparisons
// below, so the owner can reorder it by moving one line; tieLadderTest pins the order.
//
// Mirrored in frontend/src/lib/prologue/refund.ts (tieLadder).

import (
	"cmp"
	"slices"
)

// ClaimKey places a claim in the order the Prologue happened: its round (the claimant's
// 1st, 2nd or 3rd claim), then its time. Claim is the prologue_choices row id, which grows
// with time because claims queue on the game's row lock. The zero key is the earliest of
// all, which is what a card with no recorded claim (a game parked before the ladder)
// reads as.
type ClaimKey struct {
	Round int16
	Claim int64
}

// Compare returns <0 if k came before o, >0 if after, 0 if the same claim.
func (k ClaimKey) Compare(o ClaimKey) int {
	if c := cmp.Compare(k.Round, o.Round); c != 0 {
		return c
	}
	return cmp.Compare(k.Claim, o.Claim)
}

// TrackStanding is everything the ladder reads about one player on one track.
type TrackStanding struct {
	PlayerID int64
	// Natural is how many cards of the track's suit the player holds.
	Natural int
	// Anys is how many ANY ranks they placed on the track: hearts and no-asset ranks alike.
	Anys int
	// Makes is how many of those natural cards they made, rather than took.
	Makes int
	// Earliest is the earliest claim behind a natural card they hold. A player holding none
	// has no claim of this track's, so it is their earliest claim of all.
	Earliest ClaimKey
}

// Count is the player's ranks on the track, which orders players before the ladder is
// asked.
func (s TrackStanding) Count() int { return s.Natural + s.Anys }

// tieLadder is the ladder: each rung compares two standings with the same Count and
// returns <0 if a ranks higher, >0 if b does, 0 if the rung does not separate them. Rungs
// run in order, so moving a line reorders the ladder.
var tieLadder = []func(a, b TrackStanding) int{
	// 1. ANYs lose ties.
	func(a, b TrackStanding) int { return cmp.Compare(a.Anys, b.Anys) },
	// 2. Makes beat takes.
	func(a, b TrackStanding) int { return cmp.Compare(b.Makes, a.Makes) },
	// 3. Earliest claim decides, last.
	func(a, b TrackStanding) int { return a.Earliest.Compare(b.Earliest) },
}

// RankStandings orders players for one track: most ranks first, then the ladder. Two
// players the ladder cannot part (the same claim, which only a parked game's missing
// claim keys can produce) sit in player order, so the result is always the same.
func RankStandings(standings []TrackStanding) []int64 {
	sorted := slices.Clone(standings)
	slices.SortStableFunc(sorted, func(a, b TrackStanding) int {
		if c := cmp.Compare(b.Count(), a.Count()); c != 0 {
			return c
		}
		for _, rung := range tieLadder {
			if c := rung(a, b); c != 0 {
				return c
			}
		}
		return cmp.Compare(a.PlayerID, b.PlayerID)
	})
	ranked := make([]int64, len(sorted))
	for i, s := range sorted {
		ranked[i] = s.PlayerID
	}
	return ranked
}
