package game

// prologue_points.go — the Prologue's ranking by points. A house rule that replaces the ANY
// bidding, the declare and spend steps and the tie ladder (RULINGS, "Points replace the ANY
// bidding"; DECISIONS, "Points replace ANY: the screens"). The numbers are in one file
// (prologue_points_values.go); this file is the rule that applies them. On every track:
//
//   - a card asset held scores its face on its suit's track;
//   - a peer held (a heart) scores its face on the track its holder picked, counted from the end of
//     the round it was gained in, when its track becomes public;
//   - a slot that brought no asset scores what its kind is worth (moved or held) on every track;
//   - a tile's own asset held scores its own value on its type's track;
//   - each time an asset is taken from a player, that player scores on every track, at once and
//     for a peer too. It counts per take: if A takes from B and C later takes it from A, both B
//     and A score. Nothing costs a player for holding an asset (RULINGS, 2026-12-11);
//   - in round 3 the claims made before yours cost the lateness total × their count ÷ (players − 1),
//     rounded down;
//   - at two players an asset taken in round 3 scores its taker the file's special value, not its face;
//   - level players: whoever's last claim came first ranks higher.
//
// Nothing a player gains lowers one of their numbers; only round 3's lateness can take a number below
// where it started. The screens show the numbers from the board base so nobody reads a minus sign;
// that is display only and nothing here adds it.
//
// Pure: no database. The server is the only place that computes the totals and the order: it sends
// them to every client (handler/prologue_standing.go), which draws what it is sent. The client keeps
// only the per-slot preview (frontend/src/lib/prologue/points.ts), over the same values file
// (testdata/prologue_slot_points_cases.json is read by both suites). The totals' cases are
// testdata/prologue_points_cases.json, scored by testdata/prologue_points_values.json so that a
// retuned values file never breaks a test of the rule.

import (
	"cmp"
	"slices"
)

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

// PointsSlot is a slot that brought no asset: Kind is SlotKindMoved or SlotKindHeld, which the values
// file prices. A kind it does not price (a row from before the kind was kept has none) scores nothing.
type PointsSlot struct {
	PlayerID int64
	Kind     string
}

// PointsTake is one asset taken from a player, who scores the values file's takenFrom for it.
type PointsTake struct {
	FromID int64
}

// PointsAsset is an asset held, the main character left out. CardAsset says a card made it (it
// scores through its card); any other asset is a tile's own, which scores ownAsset on its type's track.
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
	// Values prices everything; nil is the shipped values file (Values). The case tests set their own
	// so that retuning the file never changes what they pin.
	Values *PointsValues
}

func (f PointsFacts) values() PointsValues {
	if f.Values != nil {
		return *f.Values
	}
	return Values
}

// PrologueRounds is the number of rounds: each player claims one tile per round.
const PrologueRounds = 3

// ClosedRound is the OpenRound of a game whose three rounds are over: every peer counts.
const ClosedRound = PrologueRounds + 1

// OpenRoundOf is the round now being claimed: 1 plus the fewest claims any player has made, or
// ClosedRound once everyone has made all of them. It reads the claims it is given, so the round and the
// claims behind it always agree (the standing sends both as one picture of the table).
func OpenRoundOf(players []int64, claims []PointsClaim) int {
	made := make(map[int64]int, len(players))
	for _, c := range claims {
		made[c.PlayerID]++
	}
	fewest := PrologueRounds
	for _, id := range players {
		fewest = min(fewest, made[id])
	}
	if fewest >= PrologueRounds {
		return ClosedRound
	}
	return fewest + 1
}

// trackOfAssetType is the track a tile's own asset feeds, by its type: holdings Power, artifacts
// Esteem and resources Knowledge.
var trackOfAssetType = map[string]string{
	"holding":  PrologueTrackPower,
	"artifact": PrologueTrackEsteem,
	"resource": PrologueTrackKnowledge,
}

// PointsTracks lists the three tracks in the order the board draws them.
var PointsTracks = []string{PrologueTrackPower, PrologueTrackKnowledge, PrologueTrackEsteem}

// TrackPoints is every player's points on every track: player id → track → points.
func TrackPoints(f PointsFacts) map[int64]map[string]int {
	out := make(map[int64]map[string]int, len(f.Players))
	for _, id := range f.Players {
		out[id] = map[string]int{PrologueTrackPower: 0, PrologueTrackKnowledge: 0, PrologueTrackEsteem: 0}
	}
	n := len(f.Players)
	v := f.values()
	for _, c := range f.Cards {
		if pts, ok := out[c.PlayerID]; ok {
			addCardPoints(pts, c, v, f.OpenRound, n)
		}
	}
	for _, s := range f.Slots {
		if pts, ok := out[s.PlayerID]; ok {
			addToEveryTrack(pts, v.NoAssetPoints(s.Kind))
		}
	}
	for _, a := range f.Assets {
		pts, ok := out[a.OwnerID]
		if !ok {
			continue
		}
		if track, own := trackOfAssetType[a.Type]; own && !a.CardAsset {
			pts[track] += v.OwnAsset
		}
	}
	for _, t := range f.Takes {
		if pts, ok := out[t.FromID]; ok {
			addToEveryTrack(pts, v.TakenFrom)
		}
	}
	// The claims made before a player's round-3 claim, counted in the order they were made.
	before := 0
	for _, c := range f.Claims {
		if c.Round != 3 {
			continue
		}
		if pts, ok := out[c.PlayerID]; ok {
			addToEveryTrack(pts, -v.Lateness(before, n))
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
func addCardPoints(pts map[string]int, c PointsCard, v PointsValues, openRound, players int) {
	p, ok := v.Face(c.Suit, c.Value)
	if !ok {
		return
	}
	// A take in round 3 at two players scores its taker the file's special value, not the face. The
	// player it was taken from still scores for the take (Takes).
	if c.MovedByTake && c.MovedRound == 3 && players == 2 {
		p = v.TwoPlayerRound3Take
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
