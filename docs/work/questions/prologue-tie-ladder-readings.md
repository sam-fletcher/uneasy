---
title: "Prologue ranking ties: how the build reads four counts the ladder leaves to the build"
checked: "The private DECISIONS 'Simultaneous Prologue rounds' entry and RULINGS 'Prologue' (the ladder as settled by the owner on 2026-12-10: rank count; more ANY ranks lose; more takes lose; more tile assets of the track's type win; fewer total assets win; whoever finished first wins). They give each rung's count in words. They do not say which claim stands behind a heart, a taken card or a no-asset rank, whether a wasted (grey) ANY rank still counts, or what 'every asset held' means when an asset was taken. The rulebook's weighted tie-break is the thing this replaces."
---

Piece 4 of the simultaneous Prologue rounds builds the settled ladder in one function
(`game/prologue_ranking_ladder.go`, mirrored in `frontend/src/lib/prologue/refund.ts`), with a
case for every rung in `game/testdata/ranking_ladder_cases.json`. Four readings inside it were
the build's, each one line to change:

1. **The claim behind each rank (last rung, "whoever finished their total first").** A held
   card's claim is the claim that last brought it to its holder: the make, or the take (a take
   replaces the maker's claim, so a taken card counts as finished later). A placed heart is a
   card, so it counts the same way. A no-asset rank's claim is the claim of the tile it came
   from. A parked game's card with no recorded claim reads as the earliest finish.
2. **Only the ANY ranks that stay on the track count.** The ranking runs after the greedy has
   greyed the wasted ANY ranks (they go back to the hand), so rung 1 and the rank count see only
   the ranks that stayed. An ANY rank refunded to the hand counts for nothing on this track.
3. **"Every asset held".** A live asset, whoever made it: an asset taken from another player
   counts for the taker and not for the maker. The main character is left out by its flag, and
   nothing else is. The small-game extra peer does not exist yet when ranking runs.

4. **A card that went back to its maker.** A made a card, B took it, and A took it back: the card
   is held by A and counts as a take for A on rung 2 (the last move was a take), though A made it
   first. A take from the maker costs as much as a take from anyone.

What a board would settle: whether any of the four should read the other way. None changes a
game unless two players are level on every rung above it.
