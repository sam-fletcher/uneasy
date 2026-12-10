package game

import "fmt"

// prologue_marginalia_cap.go — the room kept on card assets for the takes still
// possible. A house rule (DECISIONS, "Simultaneous Prologue rounds"); the book has
// no such cap.
//
// An asset holds at most MaxMarginalia notes. A take writes a note of its own on
// the asset it takes, so a card asset must never be full when a take could still
// come for it. While the Prologue's claims are open, the notes a player adds
// themselves are therefore capped below four on a card asset:
//
//	round 1 or 2   2   (an asset made in round 1 and not yet moved can be taken twice)
//	round 3        3   (one take is still possible)
//	every claim made, and every later phase   4
//
// The cap is on the asset's total, and only on notes a player adds themselves. A
// take's own note is exempt and always fits (2, then 3 after a take in round 2, then
// 4 after one in round 3). Card assets only: nothing else can be taken, so only they
// have a reason the blocked "+" can state. Tile assets and the main character are
// never capped.
//
// Mirrored in frontend/src/lib/prologue/marginaliaCap.ts. Both are tested against
// the same table (prologue_marginalia_cap_test.go, marginaliaCap.test.ts).

// MaxMarginalia is the most notes any asset holds.
const MaxMarginalia = 4

// PlayerMarginaliaCap is the most notes an asset may hold once a player adds one.
// cardAsset is whether the asset is linked to a card (linked_card_suit is set; the
// links are cleared when the claims end). choosingOpen is whether the Prologue's
// claims are still open, and round is the open round, 0 once every claim is made.
func PlayerMarginaliaCap(cardAsset, choosingOpen bool, round int) int {
	if !cardAsset || !choosingOpen {
		return MaxMarginalia
	}
	switch round {
	case 1, 2:
		return 2
	case 3:
		return 3
	default:
		return MaxMarginalia
	}
}

// CanAddPlayerMarginalia is whether a player may add a note to an asset already holding
// `total`: the cap is on the total, and the asset is never past the usual four.
func CanAddPlayerMarginalia(total int, cardAsset, choosingOpen bool, round int) bool {
	return total < PlayerMarginaliaCap(cardAsset, choosingOpen, round)
}

// MarginaliaRoomOpensIn is the first later stage at which a card asset holding
// `total` notes can take another from its player: a round (2 or 3), or 0 for the end
// of the rounds, when the claims are made and the cap is the usual four. `round` is
// the open round (1 to 3).
func MarginaliaRoomOpensIn(total, round int) int {
	for r := round + 1; r <= 3; r++ {
		if PlayerMarginaliaCap(true, true, r) > total {
			return r
		}
	}
	return 0
}

// RoomKeptMessage is the reason a card asset's "+" is blocked, naming the stage at
// which it opens. The same words are drawn by the client (marginaliaCap.ts).
func RoomKeptMessage(total, round int) string {
	const lead = "Room kept for the story of a take: "
	if r := MarginaliaRoomOpensIn(total, round); r != 0 {
		return fmt.Sprintf("%sopens in round %d", lead, r)
	}
	return lead + "opens when the rounds end"
}
