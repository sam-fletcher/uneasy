package game

// prologue_refund.go — "Max commitment" model for prologue ranking.
//
// Players place ANY ranks on specific tracks: a heart card, or a rank that came with no
// asset (a slot ANY, prologue_slot_anys). The system continuously computes which placed
// ranks are "bright" (doing work: needed to maintain the player's current slot) versus
// "grey" (wasted: would be refunded if the track resolved now). At resolution, only bright
// ranks lock in as spent; grey ranks return to the player's hand for the next track.
//
// A card is a name, never a rank, so every ANY rank is worth the same: one rank on the
// track it is placed on. Which of two grey candidates is refunded first therefore changes
// nothing about any ranking, and the order below only keeps the answer the same each time.
//
// Bright/grey is computed per player by greedy descent: if removing a rank leaves the
// player's slot unchanged, mark it grey. It runs in O(P × R) ranking calls per track,
// trivial at the player and rank counts the game uses.
//
// There is no set-aside: the players with nothing on a track are tied at zero and the tie
// ladder places them with everyone else (prologue_ranking_ladder.go).

import (
	"cmp"
	"errors"
	"slices"

	"uneasy/model"
)

// CommittedHeart is one ANY rank placed on one track by one player. It is a heart card
// (CardID is the player_cards row) or, when Slot is set, a rank that came with no asset
// (CardID is the prologue_slot_anys row). The two id spaces are separate, so identity is
// (Slot, CardID): see Key.
type CommittedHeart struct {
	PlayerID int64
	Track    string
	CardID   int64
	Slot     bool
}

// Key is the rank's identity across both kinds: the heart's card id, or the negated id of
// a no-asset rank, so the two never collide. Mirrored in refund.ts (rankKey).
func (h CommittedHeart) Key() int64 { return AnyRankKey(h.Slot, h.CardID) }

// AnyRankKey is the identity of an ANY rank: a heart's card id, or a no-asset rank's
// negated row id.
func AnyRankKey(slot bool, id int64) int64 {
	if slot {
		return -id
	}
	return id
}

// ValidateCommittedHearts checks that no ANY rank is placed on more than one track.
func ValidateCommittedHearts(committed []CommittedHeart) error {
	seen := map[int64]bool{}
	for _, h := range committed {
		if seen[h.Key()] {
			return errors.New("ANY rank committed to multiple tracks")
		}
		seen[h.Key()] = true
	}
	return nil
}

// AssetFact is one live asset as the ladder reads it: who holds it, what type it is, and
// whether it is a card asset (made or taken through a card) rather than one a claimed tile
// gave. The main character is left out by whoever builds the list: it is not counted.
type AssetFact struct {
	OwnerID   int64
	Type      model.AssetType
	CardAsset bool
}

// AssetTypeForTrack is the type of asset a track's tile assets are: holdings for Power,
// resources for Knowledge, artifacts for Esteem.
func AssetTypeForTrack(track string) model.AssetType {
	switch track {
	case PrologueTrackPower:
		return model.AssetHolding
	case PrologueTrackKnowledge:
		return model.AssetResource
	case PrologueTrackEsteem:
		return model.AssetArtifact
	}
	return ""
}

// TrackFacts is what the ranking reads besides the placed ANY ranks: who is playing, the
// cards each holds with how and when they got them, every asset held, each player's last
// claim of all (the ladder's last rung for a player with nothing on the track), and the
// claim behind each ANY rank (by AnyRankKey), for the same rung.
type TrackFacts struct {
	PlayerIDs []int64
	Cards     []PlayerCard
	Assets    []AssetFact
	LastClaim map[int64]ClaimKey
	AnyClaim  map[int64]ClaimKey
}

// StandingsForTrack reads every player's standing on a track: the cards of its suit they
// hold, the ANY ranks they placed on it, and what the ladder needs to part them.
func StandingsForTrack(track string, facts TrackFacts, committed []CommittedHeart) ([]TrackStanding, error) {
	if track != PrologueTrackPower && track != PrologueTrackKnowledge && track != PrologueTrackEsteem {
		return nil, errors.New("invalid track")
	}
	if err := ValidateCommittedHearts(committed); err != nil {
		return nil, err
	}
	suit := SuitForTrack(track)
	byPlayer := make(map[int64]*TrackStanding, len(facts.PlayerIDs))
	for _, pid := range facts.PlayerIDs {
		byPlayer[pid] = &TrackStanding{PlayerID: pid}
	}
	counted := map[int64]bool{} // players with a rank on the track, so Latest is one of its claims
	count := func(pid int64, claim ClaimKey) {
		s := byPlayer[pid]
		if !counted[pid] || claim.Compare(s.Latest) > 0 {
			s.Latest = claim
			counted[pid] = true
		}
	}
	for _, c := range facts.Cards {
		s, ok := byPlayer[c.PlayerID]
		if !ok || c.Suit != suit {
			continue
		}
		s.Natural++
		if c.ByTake {
			s.Takes++
		}
		count(c.PlayerID, c.Claim)
	}
	for _, h := range committed {
		if h.Track != track {
			continue
		}
		if s, ok := byPlayer[h.PlayerID]; ok {
			s.Anys++
			count(h.PlayerID, facts.AnyClaim[h.Key()])
		}
	}
	tileType := AssetTypeForTrack(track)
	for _, a := range facts.Assets {
		s, ok := byPlayer[a.OwnerID]
		if !ok {
			continue
		}
		s.TotalAssets++
		if !a.CardAsset && a.Type == tileType {
			s.TileAssets++
		}
	}
	out := make([]TrackStanding, 0, len(facts.PlayerIDs))
	for _, pid := range facts.PlayerIDs {
		if !counted[pid] {
			byPlayer[pid].Latest = facts.LastClaim[pid]
		}
		out = append(out, *byPlayer[pid])
	}
	return out, nil
}

// ComputeTrackRankingFromCommitments ranks every player for a single track, highest
// first, using the ANY ranks currently placed on it. Players with nothing on the track
// are in the result like anyone else, tied at zero and placed by the ladder.
func ComputeTrackRankingFromCommitments(
	track string,
	facts TrackFacts,
	committed []CommittedHeart,
) ([]int64, error) {
	standings, err := StandingsForTrack(track, facts, committed)
	if err != nil {
		return nil, err
	}
	return RankStandings(standings), nil
}

// ComputeBrightHearts determines which ANY ranks placed on a track are bright (needed to
// maintain the player's final slot) vs grey (would be refunded if the track resolved now).
// The greedy walks each player's ranks in a fixed order; a rank is greyed if removing it
// (along with already-greyed ones) leaves the player at the same final slot.
//
// Returns brightSet[playerID][rank key] = true. Ranks placed on this track but absent from
// brightSet are grey.
func ComputeBrightHearts(
	track string,
	facts TrackFacts,
	committed []CommittedHeart,
) (map[int64]map[int64]bool, error) {
	baseline, err := computeFinalSlots(track, facts, committed)
	if err != nil {
		return nil, err
	}

	perPlayer := map[int64][]CommittedHeart{}
	for _, h := range committed {
		if h.Track == track {
			perPlayer[h.PlayerID] = append(perPlayer[h.PlayerID], h)
		}
	}
	for pid := range perPlayer {
		hs := perPlayer[pid]
		// Every rank is worth the same, so any fixed order will do: no-asset ranks go
		// first, then by id, highest first (the old "highest value first" had a card's
		// weight to go by).
		slices.SortStableFunc(hs, func(a, b CommittedHeart) int {
			if a.Slot != b.Slot {
				if a.Slot {
					return -1
				}
				return 1
			}
			return cmp.Compare(b.CardID, a.CardID)
		})
		perPlayer[pid] = hs
	}

	bright := map[int64]map[int64]bool{}
	for pid, hs := range perPlayer {
		bright[pid] = map[int64]bool{}
		greyed := map[int64]bool{}
		for _, h := range hs {
			trial := make([]CommittedHeart, 0, len(committed))
			for _, c := range committed {
				if c.Key() == h.Key() || greyed[c.Key()] {
					continue
				}
				trial = append(trial, c)
			}
			trialSlots, err := computeFinalSlots(track, facts, trial)
			if err != nil {
				return nil, err
			}
			if trialSlots[pid] == baseline[pid] {
				greyed[h.Key()] = true
			}
		}
		for _, h := range hs {
			if !greyed[h.Key()] {
				bright[pid][h.Key()] = true
			}
		}
	}
	return bright, nil
}

// computeFinalSlots returns each player's final rank slot (1..5) for the given placed
// ranks: the ranking, in order, laid onto the slots no dummy token holds.
func computeFinalSlots(
	track string,
	facts TrackFacts,
	committed []CommittedHeart,
) (map[int64]int, error) {
	ranked, err := ComputeTrackRankingFromCommitments(track, facts, committed)
	if err != nil {
		return nil, err
	}
	open := openRanksForCount(len(facts.PlayerIDs))
	out := make(map[int64]int, len(ranked))
	for i, pid := range ranked {
		if i >= len(open) {
			break
		}
		out[pid] = open[i]
	}
	return out, nil
}

// openRanksForCount returns the rank slots (1..5) that aren't blocked
// by dummy tokens given the player count, in ascending order.
// Mirrors the openRanks helper in handler/prologue_ranking.go.
func openRanksForCount(n int) []int {
	var dummies []int
	switch n {
	case 4:
		dummies = []int{3}
	case 3:
		dummies = []int{1, 5}
	case 2:
		dummies = []int{1, 3, 5}
	}
	out := make([]int, 0, 5)
	for r := 1; r <= 5; r++ {
		skip := slices.Contains(dummies, r)
		if !skip {
			out = append(out, r)
		}
	}
	return out
}
