---
title: "Prologue ranking ties: four readings the build chose inside the owner's ladder"
checked: "The private DECISIONS 'Simultaneous Prologue rounds' entry (the ladder: fewer ANY ranks placed on the track, then more of the track's assets made, then earliest claim, settled 2026-12-10) and RULINGS 'Prologue'. They fix the order of the three rungs and say the claim decides last. They do not say which claim's time counts for a player who holds several cards of a track, whether a heart and a no-asset rank count alike as ANY ranks, what counts as a 'make' for a card moved twice, or what a player with no card of the track at all reads as. The rulebook's weighted tie-break is the thing this replaces, so it cannot settle them."
---

Piece 4 of the simultaneous Prologue rounds builds the tie ladder in one function
(`game/prologue_ranking_ladder.go`, mirrored in `frontend/src/lib/prologue/refund.ts`) with a
table test both sides read (`game/testdata/ranking_ladder_cases.json`). The three rungs are as
the owner ordered them. Four readings inside them were the build's choice. Each is one line to
change.

1. **Which claim's time counts for "earliest claim".** A player who holds several cards of the
   track's suit has several claims behind them. The build uses the earliest claim behind any
   natural card they hold on that track (round, then claim order). The alternative is the
   latest, or the claim of the best-ranked card.
2. **Hearts and no-asset ranks are both "ANY ranks placed on that track".** Rung 1 counts them
   together: placing either on a track loses a tie the same way. The alternative is that a
   no-asset rank (which can never be taken or broken) loses harder than a heart.
3. **"Made, not taken" counts held natural cards only.** A card made by someone and since taken
   from them counts as a take for its new holder and not as a make for anyone. An ANY rank is
   neither, so it never adds to the makes count.
4. **A player with no card of the track.** They are tied at zero with every other such player.
   Their "earliest claim" reads as their first claim of the game, so among them the player who
   claimed earliest ranks higher.

What a board would settle: whether any of the four should read the other way. None changes
a game's result unless two players are level on the track's rank count.
