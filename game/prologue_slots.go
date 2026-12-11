package game

// prologue_slots.go — what each card on a claimed Prologue tile does: make, take
// or ANY. A house rule (DECISIONS, "Simultaneous Prologue rounds"); the book has
// only make and take, and wastes a card the claimant already holds.
//
//	make  nobody holds the card, so the claimant makes its asset.
//	take  another player holds it, and it has not moved this round, so the
//	      claimant takes it. Takes come only from assets made (or moved) in an
//	      earlier round, so an asset changes hands at most once per round, and an
//	      asset made this round cannot be taken in it.
//	ANY   anything else: the card was made or moved this round, or the claimant
//	      already holds it. ANY, with no asset; it cannot be taken. The
//	      player keeps it.
//
// Naming: "ANY" here is the slot's outcome. The code has long called a *heart*
// card an "ANY" too (the Prologue's sealed peers show the code ANY on the board); a heart and a slot
// ANY are different things, so this file and its callers say "slot ANY" for the outcome.
//
// Mirrored in frontend/src/lib/prologue/choosing.ts; both read game/testdata/slot_outcome_cases.json.

// SlotOutcome is what one card slot of a claim does.
type SlotOutcome string

const (
	// SlotMake: nobody holds the card; the claimant makes its asset.
	SlotMake SlotOutcome = "make"
	// SlotTake: another player holds the card and it has not moved this round.
	SlotTake SlotOutcome = "take"
	// SlotAny: ANY, with no asset (see the file comment).
	SlotAny SlotOutcome = "any"
)

// HeldCard is a card someone holds, as the slot rule reads it.
type HeldCard struct {
	// HolderID is the player who holds the card now.
	HolderID int64
	// MovedRound is the round the card was last made or taken in; 0 when it has no
	// round (a card from before rounds were recorded), which reads as an earlier
	// round.
	MovedRound int
}

// ClaimSlotOutcome is the outcome of one card slot for a claim by claimerID in
// `round`. held is nil when nobody holds the card.
func ClaimSlotOutcome(held *HeldCard, claimerID int64, round int) SlotOutcome {
	switch {
	case held == nil:
		return SlotMake
	case held.HolderID == claimerID:
		return SlotAny
	case held.MovedRound == round:
		return SlotAny
	default:
		return SlotTake
	}
}

// What a slot with no asset scores on every track (RULINGS, "Points replace the ANY bidding"):
// 16 when the card moved this round, 8 when the claimer already holds it. The claim records
// which one on the prologue_slot_anys row, because a take later changes who holds the card.
// (11 and 3 until the owner replaced the cost per asset, 2026-12-11; migration 078 converted the rows.)
const (
	NoAssetPointsMoved = 16
	NoAssetPointsOwn   = 8
)

// SlotAnyPoints is what a no-asset slot scores: held is the card's hand before the claim, which
// a no-asset slot always has (nobody holding the card makes it a make).
func SlotAnyPoints(held *HeldCard, claimerID int64) int {
	if held != nil && held.HolderID == claimerID {
		return NoAssetPointsOwn
	}
	return NoAssetPointsMoved
}

// ValidPeerTrack reports whether track is one a peer can serve on.
func ValidPeerTrack(track string) bool {
	switch track {
	case PrologueTrackPower, PrologueTrackKnowledge, PrologueTrackEsteem:
		return true
	}
	return false
}
