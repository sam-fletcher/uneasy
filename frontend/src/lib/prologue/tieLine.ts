// tieLine.ts — the one line a board draws when players are level (owner, 2026-12-11; DECISIONS,
// "Screen anatomy" → "Prologue score updates"). It is drawn only on the closing's final board, and
// only when that board has a tie; the live board draws none in any round, because a tie decides
// nothing until the closing. It names nobody and no track: the board's own numbers say who is level.
//
// This replaced a sentence per tie ("bob and dave are level on Knowledge at 176: bob finished
// claiming first, so ranks higher."). "Claim" is the word every Prologue screen uses; "completed
// their retinue" was rejected, since a retinue keeps changing through the Main Event.
//
// The rule it states is the server's (game/prologue_points.go): level players are parted by whose
// last claim came first.

export const TIE_LINE = 'Ties go to whoever finished claiming first.';
