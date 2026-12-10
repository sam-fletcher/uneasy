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
//	      already holds it. A wild rank with no asset; it cannot be taken. The
//	      player keeps it.
//
// Naming: "ANY" here is the slot's outcome. The code has long called a *heart*
// card an "ANY card" too (PlaceableAnyCount, refund.ts); a heart and a slot ANY are both "ANY ranks" once held
// (prologue_refund.go), but this file and its callers say "slot ANY" for the outcome.
//
// Mirrored in frontend/src/lib/prologue/choosing.ts (slotOutcome). The picker
// shows each slot's outcome before the claim from the same rule, the claim carries
// what it showed, and the server refuses the claim if the outcome under the game
// lock differs (handler.ChoosePrologue). The two must agree, and both are tested
// against the same table of cases (prologue_slots_test.go, choosing.test.ts).

// SlotOutcome is what one card slot of a claim does.
type SlotOutcome string

const (
	// SlotMake: nobody holds the card; the claimant makes its asset.
	SlotMake SlotOutcome = "make"
	// SlotTake: another player holds the card and it has not moved this round.
	SlotTake SlotOutcome = "take"
	// SlotAny: a wild rank with no asset (see the file comment).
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
