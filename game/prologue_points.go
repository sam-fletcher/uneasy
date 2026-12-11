package game

// prologue_points.go — the Prologue's ranking by points. A house rule that replaces the ANY
// bidding, the declare and spend steps and the tie ladder (RULINGS, "Points replace the ANY
// bidding"; DECISIONS, "Points replace ANY: the screens").
//
// Each player has one number per track, and the highest ranks first. On every track:
//
//   - a card asset held scores its face on its suit's track (Ace 99, King 98, Queen 97, Jack 96);
//   - a peer held (a heart) scores its face (Ace 95 to Jack 92) on the track its holder picked,
//     counted from the end of the round it was gained in, when its track becomes public;
//   - a slot that brought no asset adds the points recorded with it (16 when its card had moved
//     this round, 8 when the claimer held it already) to every track;
//   - a tile's own asset held adds 7 to its type's track;
//   - each time an asset is taken from a player, that player scores 5 on every track, at once and
//     for a peer too. It counts per take: if A takes from B and C later takes it from A, both B
//     and A score 5. Nothing costs a player for holding an asset (RULINGS, 2026-12-11);
//   - in round 3 the claims made before yours cost 10 × their count ÷ (players − 1), rounded down;
//   - at two players an asset taken in round 3 scores nothing for its taker;
//   - level players: whoever's last claim came first ranks higher.
//
// Nothing a player gains lowers one of their numbers; only round 3's lateness can take a number below
// where it started, by 10 at most. The screens show the numbers from 100 so nobody reads a minus sign;
// that is display only and nothing here adds it.
//
// Pure: no database, so the unit tests and the client's copy (frontend/src/lib/prologue/points.ts)
// run the same cases (testdata/prologue_slot_points_cases.json for one slot,
// testdata/prologue_points_cases.json for the totals and the order).

import (
	"cmp"
	"slices"
)

// The face values (RULINGS, "Points replace the ANY bidding").
var (
	cardFacePoints = map[string]int{"A": 99, "K": 98, "Q": 97, "J": 96}
	peerFacePoints = map[string]int{"A": 95, "K": 94, "Q": 93, "J": 92}
)

const (
	// OwnAssetPoints is what a tile's own asset adds to its type's track.
	OwnAssetPoints = 7
	// TakenFromPoints is what a player scores on every track each time an asset is taken from them.
	TakenFromPoints = 5
	// LatenessTotal is what the last claim of round 3 pays, spread over the claims before it.
	LatenessTotal = 10
)

// FacePoints is a card's face value: its asset's (99 to 96) or, for a heart, its peer's (95 to 92).
// It reports false for a face the deck does not have.
func FacePoints(suit rune, value string) (int, bool) {
	table := cardFacePoints
	if suit == SuitHearts {
		table = peerFacePoints
	}
	p, ok := table[value]
	return p, ok
}

// PointsCard is a card held, as the points read it.
type PointsCard struct {
	PlayerID int64
	Suit     rune
	Value    string
	// PeerTrack is the track a heart serves on ("" for a heart with none, which scores nothing,
	// and for any other card).
	PeerTrack string
	// MovedRound is the round the card was last made or taken in; 0 when none was recorded
	// (it then reads as an earlier round).
	MovedRound int
	// MovedByTake: the holder took the card's asset (false: they made it).
	MovedByTake bool
}

// PointsSlot is a slot that brought no asset: Points is what it was recorded as scoring (16 or 8).
type PointsSlot struct {
	PlayerID int64
	Points   int
}

// PointsTake is one asset taken from a player, who scores TakenFromPoints for it.
type PointsTake struct {
	FromID int64
}

// PointsAsset is an asset held, the main character left out. CardAsset says a card made it (it
// scores through its card); any other asset is a tile's own, which scores 7 on its type's track.
type PointsAsset struct {
	OwnerID   int64
	Type      string // the asset type: "peer", "holding", "artifact" or "resource"
	CardAsset bool
}

// PointsClaim is one claim, in the order they were made.
type PointsClaim struct {
	PlayerID int64
	Round    int
}

// PointsFacts is everything the points read. Claims must be in the order they were made.
type PointsFacts struct {
	Players []int64
	Cards   []PointsCard
	Slots   []PointsSlot
	Assets  []PointsAsset
	// Takes is every asset taken during the rounds, one entry per take, so a chain counts each link.
	Takes  []PointsTake
	Claims []PointsClaim
	// OpenRound is the round now being claimed, or ClosedRound when the choosing is over. A peer
	// gained in the open round or later is sealed, so it does not count yet.
	OpenRound int
}

// ClosedRound is the OpenRound of a game whose three rounds are over: every peer counts.
const ClosedRound = 4

// trackOfAssetType is the track a tile's own asset feeds, by its type: holdings Power, artifacts
// Esteem and resources Knowledge.
var trackOfAssetType = map[string]string{
	"holding":  PrologueTrackPower,
	"artifact": PrologueTrackEsteem,
	"resource": PrologueTrackKnowledge,
}

// PointsTracks lists the three tracks in the order the board draws them.
var PointsTracks = []string{PrologueTrackPower, PrologueTrackKnowledge, PrologueTrackEsteem}

// Lateness is what a claim made after `before` others in round 3 pays on every track:
// 10 × before ÷ (players − 1), rounded down. 0 and 10 at two players, 0/5/10 at three, 0/3/6/10
// at four, 0/2/5/7/10 at five.
func Lateness(before, players int) int {
	if players < 2 {
		return 0
	}
	return LatenessTotal * before / (players - 1)
}

// TrackPoints is every player's points on every track: player id → track → points.
func TrackPoints(f PointsFacts) map[int64]map[string]int {
	out := make(map[int64]map[string]int, len(f.Players))
	for _, id := range f.Players {
		out[id] = map[string]int{PrologueTrackPower: 0, PrologueTrackKnowledge: 0, PrologueTrackEsteem: 0}
	}
	n := len(f.Players)
	for _, c := range f.Cards {
		if pts, ok := out[c.PlayerID]; ok {
			addCardPoints(pts, c, f.OpenRound, n)
		}
	}
	for _, s := range f.Slots {
		if pts, ok := out[s.PlayerID]; ok {
			addToEveryTrack(pts, s.Points)
		}
	}
	for _, a := range f.Assets {
		pts, ok := out[a.OwnerID]
		if !ok {
			continue
		}
		if track, own := trackOfAssetType[a.Type]; own && !a.CardAsset {
			pts[track] += OwnAssetPoints
		}
	}
	for _, t := range f.Takes {
		if pts, ok := out[t.FromID]; ok {
			addToEveryTrack(pts, TakenFromPoints)
		}
	}
	// The claims made before a player's round-3 claim, counted in the order they were made.
	before := 0
	for _, c := range f.Claims {
		if c.Round != 3 {
			continue
		}
		if pts, ok := out[c.PlayerID]; ok {
			addToEveryTrack(pts, -Lateness(before, n))
		}
		before++
	}
	return out
}

func addToEveryTrack(pts map[string]int, delta int) {
	for _, t := range PointsTracks {
		pts[t] += delta
	}
}

// addCardPoints adds what one card scores: its face on its suit's track, or for a peer on the track
// its holder picked, once the round it was gained in is over.
func addCardPoints(pts map[string]int, c PointsCard, openRound, players int) {
	// A take in round 3 at two players scores nothing for its taker. The player it was taken from
	// still scores their 5 (Takes).
	if c.MovedByTake && c.MovedRound == 3 && players == 2 {
		return
	}
	p, ok := FacePoints(c.Suit, c.Value)
	if !ok {
		return
	}
	if c.Suit == SuitHearts {
		if c.MovedRound < openRound && ValidPeerTrack(c.PeerTrack) {
			pts[c.PeerTrack] += p
		}
		return
	}
	if track := trackOfSuit(c.Suit); track != "" {
		pts[track] += p
	}
}

// trackOfSuit is the track a card asset of this suit scores on: clubs Power, diamonds Knowledge,
// spades Esteem. Hearts serve the track their holder picks, so they have none here.
func trackOfSuit(suit rune) string {
	switch suit {
	case SuitClubs:
		return PrologueTrackPower
	case SuitDiamonds:
		return PrologueTrackKnowledge
	case SuitSpades:
		return PrologueTrackEsteem
	}
	return ""
}

// RankTracks ranks every player on each track by points, highest first. Level players are
// parted by whose last claim came first; a player with no claim sorts last, and two with
// none by id, so the order is always the same.
func RankTracks(f PointsFacts) map[string][]int64 {
	pts := TrackPoints(f)
	last := make(map[int64]int, len(f.Players))
	for i, c := range f.Claims {
		last[c.PlayerID] = i
	}
	lastClaim := func(id int64) int {
		if i, ok := last[id]; ok {
			return i
		}
		return len(f.Claims)
	}
	out := make(map[string][]int64, len(PointsTracks))
	for _, t := range PointsTracks {
		ranked := slices.Clone(f.Players)
		slices.SortStableFunc(ranked, func(a, b int64) int {
			if c := cmp.Compare(pts[b][t], pts[a][t]); c != 0 {
				return c
			}
			if c := cmp.Compare(lastClaim(a), lastClaim(b)); c != 0 {
				return c
			}
			return cmp.Compare(a, b)
		})
		out[t] = ranked
	}
	return out
}
