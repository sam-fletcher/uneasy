// lawsRumorsWords.ts — what laws and rumors ARE, in the owner's words. One copy, read by Help's
// Public Record tab, the empty Laws and Rumors tabs and the Prologue's claim sheets for a law
// or a rumor (DECISIONS, Screen anatomy, "Laws and rumors explained", 2026-12-15).
//
// "NOT ANY DICE" IS A DELIBERATE DEPARTURE. The book lets a decree change the game's rules, so
// "affect your characters but not any dice" is not quite the book's; the app says it anyway
// because a law here never edits a roll. The owner ruled that it stays true of decrees in the
// app: RULINGS, "Deliberate departures from the book" (docs/rulings/deliberate-departures-from-the-book.md)
// and the ruling above. Whoever edits these sentences should read both first.
//
// "Up to the Monarch to enforce" stays in the words at a table where nobody claimed the Monarch's
// title (ADR-007 allows one), in Help's sentence and the law words alike. With no Monarch perhaps
// the law isn't being enforced, a connection the players can make themselves. So there is no "if
// there is one" and no wording that follows the table's state. True Rumor and False Rumor get the rumor words like every other rumor.

/** Help's words, for both: three sentences, the first two shared and the third split between laws and rumors. */
export const LAWS_AND_RUMORS_WORDS =
	"Laws and rumors in the Public Record are part of the story you're telling. They affect your characters but not any dice. Laws are up to the Monarch to enforce; rumors may or may not be true.";

/** Where only laws are in question: an empty Laws tab, a law's claim sheet. */
export const LAW_WORDS =
	"Laws are part of the story you're telling, and are up to the Monarch to enforce. They affect your characters but not any dice.";

/** Where only rumors are in question: an empty Rumors tab, a rumor's claim sheet. */
export const RUMOR_WORDS =
	"Rumors are part of the story you're telling, and may or may not be true. They affect your characters but not any dice.";
