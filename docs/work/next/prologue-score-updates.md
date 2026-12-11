---
title: "Prologue: the tile's own +7 as a row, your standing behind the podium, no mid-round tie line"
order: 335
---

From the "Prologue score updates" design board (owner, 2026-12-11; private DECISIONS, Screen
anatomy, "Prologue score updates"; boards `SU1-11`, `SU2-20` to `SU2-22` and `SU2-31` on that
board's private canvas). A playtester claimed a title and was confused when their rankings moved:
the "+7 EST" beside the category's name was the most prominent number on the screen, and right
after the claim "Your standing" showed the next player's standing, because the screen turns into
that player's faded copy. The cost per asset that made Esteem fall has already gone (#432). This
item is the screen side. Suggested model: Sonnet. It moves the live board from the Play pane into the
title bar's sheet, which runs across the copy, the real viewer and the page's live state.

**1. The tile's own asset is a row in the opened tile.** The category heading loses its number
(`.sheet-own`, "+7 EST", in `PrologueView.svelte`) and keeps only the card tracks' codes. An
opened tile gains a row for the asset every tile in that category makes, before the card rows,
drawn like them: the type's icon, "Make a new artifact" (holding, resource), the podium, then
"+7 ESTEEM" (POWER, KNOWLEDGE), with the number from `POINTS_VALUES.ownAsset`. A claimed tile
draws the row with its track word and no number, as its card rows do.

**2. "held by", not "now held by".** A claimed tile's rows drop "now": "— held by alice", and
"Held by" where the row starts with it. "Already held by" is a different case and stays.

**3. No tie line while the rounds run.** The live board (`TrackBoard` with `live`) draws no tie
lines in any round; the sealed-peer lines under it stay. On the closing's final board
(`ClosingStage` → `StandingsRecap` → `TrackBoard` with `scores`) the per-tie sentences become
one line, drawn only when the board has a tie: "Ties go to whoever finished claiming first." The
end screen (`EndedView`) draws none today and still draws none. `tieLine.ts` and its tests shrink
to match.

**4. The podium from the Prologue's first round.** `podiumShown` (`rankingsSheet.ts`) is true in
the Prologue's choosing as well, so the title bar is Home · title · podium · Help, as in the Main
Event. In the Prologue the Rankings sheet shows the live board (each player's number, the viewer's
own in deep gold, the viewer's own sealed peer on their box and everyone else's as lines under it)
with no Now/After chips and no warning. The sheet is always drawn for the real viewer, never the
copied player. It is the same from every pane. Opening it asks for a fresh board, as `onOpen`
does today.

- **No blue dot for the Prologue.** Neither a claim nor a round's end lights the podium or the
  row. The Prologue's own update still lights the podium on row 1, as built.
- **Through the closing.** The podium stays through the Prologue's closing (owner, 2026-12-11), and
  its sheet there shows the closing's final board.

**5. The Play row links to the sheet.** `StandingStrip`'s "Your standing" disclosure becomes a
link row: the podium, "Rankings", and under it the subtitle "Power · Knowledge · Esteem" (the
owner's idea: the tracks' full names somewhere in the play area, so the codes read), then the ›
that opens the same sheet. There is no strip of pips (in a copy it would show the copied player's
ranks), no board inline and no blue dot. A copy draws the row as it is; it reads the same for
everyone. `StandingStrip`'s header comment, which explains the strip and the dot, is rewritten.

**What stays.** The copy stays exact (the owner confirmed it, 2026-12-11): inside a watcher's copy, an opened tile's "+N" are the
copied player's, as built. No line sums up a claim, and the chat gets no points lines.

Verify at 375px, three players, from alice's seat: before her claim, the heading with no number
and an opened Titles tile with the "+7 ESTEEM" row first; right after her claim (bob's faded copy),
the podium in the title bar, unfaded, opening a sheet with alice's numbers in gold; the sheet
opened from Chat; a claimed tile reading "held by"; a mid-round tie with no tie line; the closing
with a tie and the one generic line; and the podium in the Main Event unchanged (Now/After chips,
the row-1 dot).
