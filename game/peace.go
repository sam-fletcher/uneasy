package game

// peace.go — the rules of a war's peace talks that need no database (RULINGS, Make War,
// "Peace is one price per player, agreed in at most two rounds", owner 2026-12-31 and
// 2027-01-01).

import (
	"cmp"
	"slices"
)

// The step an open offer is at. An offer that is no longer open has its status instead
// (PeaceAccepted, PeaceRejected).
const (
	// PeaceStepAnswering: every other player answers the first offer.
	PeaceStepAnswering = "answering"
	// PeaceStepRevising: the proposer writes the final offer.
	PeaceStepRevising = "revising"
	// PeaceStepFinal: the final offer is accepted or refused.
	PeaceStepFinal = "final"
)

// A player's answer to the first offer.
const (
	PeaceAnswerAccept  = "accept"
	PeaceAnswerChanges = "changes"
	PeaceAnswerRefuse  = "refuse"
)

// How a player pays under peace terms. One kind per player, never two.
const (
	PeacePriceNothing = "nothing"
	PeacePriceBreak   = "break" // tear a marginalia on one or more of their assets
	PeacePriceGive    = "give"  // one asset to one player in the war
	// PeacePriceLeverage is refused until the picks after a peace are built: which
	// assets to leverage is always the payer's to pick, afterwards.
	PeacePriceLeverage = "leverage"
)

// PeaceBreak is one asset broken under peace terms, and the marginalia torn on it.
type PeaceBreak struct {
	AssetID      int64 `json:"asset_id"`
	MarginaliaID int64 `json:"marginalia_id"`
}

// PeacePrice is what one player pays under peace terms.
type PeacePrice struct {
	PlayerID   int64        `json:"player_id"`
	Kind       string       `json:"kind"`
	Breaks     []PeaceBreak `json:"breaks,omitempty"`       // PeacePriceBreak
	AssetID    int64        `json:"asset_id,omitempty"`     // PeacePriceGive
	ToPlayerID int64        `json:"to_player_id,omitempty"` // PeacePriceGive
}

// CanonicalPrices is the one form a list of prices is stored and compared in: a player
// paying nothing is left out, so a player who has joined since and pays nothing changes
// nothing; the rest are in player order, each with only what its kind uses, and broken
// assets in asset order. It never returns nil.
func CanonicalPrices(prices []PeacePrice) []PeacePrice {
	out := []PeacePrice{}
	for _, p := range prices {
		c := PeacePrice{PlayerID: p.PlayerID, Kind: p.Kind}
		switch p.Kind {
		case PeacePriceNothing:
			continue
		case PeacePriceBreak:
			c.Breaks = slices.Clone(p.Breaks)
			slices.SortFunc(c.Breaks, func(a, b PeaceBreak) int { return cmp.Compare(a.AssetID, b.AssetID) })
		case PeacePriceGive:
			c.AssetID, c.ToPlayerID = p.AssetID, p.ToPlayerID
		}
		out = append(out, c)
	}
	slices.SortStableFunc(out, func(a, b PeacePrice) int { return cmp.Compare(a.PlayerID, b.PlayerID) })
	return out
}

// SamePrices reports whether two lists of prices ask the same of everyone.
func SamePrices(a, b []PeacePrice) bool {
	return slices.EqualFunc(CanonicalPrices(a), CanonicalPrices(b), func(x, y PeacePrice) bool {
		return x.PlayerID == y.PlayerID && x.Kind == y.Kind && x.AssetID == y.AssetID &&
			x.ToPlayerID == y.ToPlayerID && slices.Equal(x.Breaks, y.Breaks)
	})
}

// PeaceAwaited is who an open offer waits on, and the one definition of it: the row
// state's waitees, the war views and the moves all ask here.
//
//   - answering: everyone else who has not answered (a player who suggested changes has,
//     though they have not said yes);
//   - revising: the proposer, for the final offer;
//   - final: everyone who has not said yes to it.
//
// active is the war's players who haven't surrendered; answered holds who has answered the
// first offer; agreed holds who has said yes to the offer that stands, the proposer
// included.
func PeaceAwaited(step string, active []int64, proposerID int64, answered, agreed map[int64]bool) []int64 {
	var out []int64
	for _, p := range active {
		switch {
		case step == PeaceStepRevising:
			if p == proposerID {
				out = append(out, p)
			}
		case agreed[p]:
		case step == PeaceStepAnswering && answered[p]:
		default:
			out = append(out, p)
		}
	}
	return out
}

// PeaceAllAgreed reports whether every active player has said yes to the offer that
// stands, which is peace.
func PeaceAllAgreed(active []int64, agreed map[int64]bool) bool {
	return !slices.ContainsFunc(active, func(p int64) bool { return !agreed[p] })
}
