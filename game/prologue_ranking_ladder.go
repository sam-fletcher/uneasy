package game

// prologue_ranking_ladder.go — how one track's ranking is decided, including every
// tie. A house rule that replaces the book's weighted cards and its step 6, where the
// top player orders the players with nothing on a track (DECISIONS, "Simultaneous
// Prologue rounds"; the owner settled the ladder on 2026-12-10).
//
// A card is a name, never a rank. Each rung is a count for one player on one track, taken
// when the rounds end, and players are sorted by those counts rung by rung, the way the
// book's "highest card, then next highest" works. Players are never compared head to
// head: each rung is one number per player, so the order is a total order, where pairwise
// "beats" can loop with three or more tied (A beats B beats C beats A).
//
//  0. Rank count: the cards of the track's suit held, plus the ANY ranks declared on this
//     track (hearts and no-asset ranks alike). More ranks sit higher. Players with
//     nothing on the track are tied at zero, and the rungs below sort them too.
//  1. More ANY ranks on the track loses. A heart and a no-asset rank count the same.
//  2. More takes loses: of the track's cards held, how many were taken rather than made.
//  3. More tile assets of the track's type wins: the assets a claimed tile itself gives
//     ("Your new holding"), not card assets. Holdings for Power, resources for Knowledge,
//     artifacts for Esteem.
//  4. Fewer total assets wins, a catch-up rung: every asset held when the rounds end,
//     card and tile, peers, holdings, resources and artifacts alike, leaving out the main
//     character (everyone has exactly one) and the small-game extra peer (made after
//     ranking).
//  5. Whoever finished their total first wins: the latest claim that brought a rank the
//     player still counts on this track, the earlier round and then the earlier time
//     ranking higher. A player on zero has no such claim, so it is their last claim of
//     the Prologue. This rung always decides, because no two claims share a time.
//
// The ladder is not explained in the main UI (the owner: it would be awkward to track at
// a physical table), so nothing on screen names a rung. It is a list of comparisons
// below, so the owner can reorder it by moving one line; TestTieLadder_Order pins the
// order.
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
	// Anys is how many ANY ranks they declared on the track: hearts and no-asset ranks alike.
	Anys int
	// Takes is how many of those natural cards they took rather than made.
	Takes int
	// TileAssets is how many assets of the track's type they hold that a claimed tile gave
	// (not card assets).
	TileAssets int
	// TotalAssets is every asset they hold, card and tile, less the main character.
	TotalAssets int
	// Latest is the latest claim behind a rank they count on the track, or their last
	// claim of all if they count none.
	Latest ClaimKey
}

// Count is the player's ranks on the track, which orders players before the ladder is
// asked (rung 0).
func (s TrackStanding) Count() int { return s.Natural + s.Anys }

// tieLadder is the ladder below rung 0: each rung compares two standings with the same
// Count and returns <0 if a ranks higher, >0 if b does, 0 if the rung does not separate
// them. Each is a comparison of one number per player, so the whole is a total order.
// Rungs run in order, so moving a line reorders the ladder.
var tieLadder = []func(a, b TrackStanding) int{
	// 1. More ANY ranks on the track loses.
	func(a, b TrackStanding) int { return cmp.Compare(a.Anys, b.Anys) },
	// 2. More takes loses.
	func(a, b TrackStanding) int { return cmp.Compare(a.Takes, b.Takes) },
	// 3. More tile assets of the track's type wins.
	func(a, b TrackStanding) int { return cmp.Compare(b.TileAssets, a.TileAssets) },
	// 4. Fewer total assets wins.
	func(a, b TrackStanding) int { return cmp.Compare(a.TotalAssets, b.TotalAssets) },
	// 5. Whoever finished their total first wins, and always decides.
	func(a, b TrackStanding) int { return a.Latest.Compare(b.Latest) },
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
