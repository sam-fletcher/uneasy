# Prologue points board

A design session: no product code. The owner ran the board on the private design canvas, pages
`p1` to `p3` (passes 1 to 3), after ruling on 2026-12-10 that points replace the Prologue's ANY
bidding. The economy itself came from an analysis before the board; the board decided how it
looks. Stacked on `claude/prologue-rounds` (#414): it edits that branch's tracker only.

## What changed and why

- **The frame.** Each player has one number per track, and the highest ranks first. Cards score
  by face, a peer scores on the track its holder picks (sealed until the round ends), and the
  declare steps, the spending, the refunds and the tie ladder all go. The rule list is in
  `next/prologue-points-ranking.md`. The aim is for the tension to sit in the three claim rounds,
  not in a bidding step afterwards that few players understood.
- **What the board settled** (the rulings, and what lost, are in the private decisions file under
  "Simultaneous Prologue rounds" › "Points replace ANY: the screens"; the private rulings file has
  the rule, and older entries in both are marked superseded):
  - Numbers appear only in an opened tile, where the track word sat ("+94 ANY TRACK", "+99
    POWER", "+11 ALL TRACKS"). The grid stays as built. The owner first asked for an ↑ beside each
    number, then agreed to drop it: a sealed track makes the arrow unreliable.
  - A slot with no asset reads ALL, not ANY: it scores on every track.
  - Each category title carries its own asset's +7 ("Titles +7 EST").
  - The board is the ladder as built with each player's number in place of the pips: 14px
    secondary, the viewer's own score in deep gold (the colour of their square in Your standing).
    It starts at 100 on screen so nobody reads a minus sign, and it updates live, the same for
    everyone.
  - A sealed peer: on the viewer's own box, a grey lock and "+94", summed per track. Others get a
    short line each under the board, never a mark on the boxes: a mark on all three boxes read as
    the points landing on all three.
  - Ties get one line, only when they happen. The help keeps two short scoring lines. It explains
    no number a screen shows, never mentions round 3's lateness, and leaves ties and peers to the
    screens that show them.
  - A peer's track is picked on the claim sheet ("*Brother Aldric* serves you in…" and three
    chips). A made peer also gets a required marginalia about how it serves, with grey per-track
    placeholder text and no suggestions. The box appears once a track is picked, since its question
    names the track. Every take now says "Adds 1 marginalia to …". The screens say "marginalia",
    never "note".
- **Build items:** `prologue-points-peer-track.md` and `prologue-points-tiles.md`, which can run
  in parallel, then `prologue-points-ranking.md` (the points engine, removing the declare and spend
  steps, and the board). Sealing the serving marginalia is deferred, by the owner's choice, to
  `prologue-seal-serving-marginalia.md`.
- **Answered and deleted:** `questions/prologue-tie-ladder-readings.md`,
  `prologue-room-kept-wording.md`, `prologue-help-linked-word.md` and
  `prologue-help-room-kept-line.md`. The ladder is gone. The help's wording answers carry into the
  ranking item. `next/prologue-simultaneous-rounds.md` now points at the three items.
- **Stale gold, found on the way:** nothing draws the top rank in gold any more, yet `app.css` and
  the style guide still list it, and `topRanks` in `tableHeader.ts` is unused. The ranking item
  removes all three.

## How it was verified

`make tracker-check`. The repo changes are tracker files only. The as-built screens on the board
came from a seeded dev game on this branch's own server, at 375px. The file and symbol names the
items give were grep-checked on `claude/prologue-rounds` at 23750ce1.

## Behaviour changes to look at before merging

None. Tracker files only.

## Open questions for the owner

None. The owner signed off pass 3 (page `p3`) as drawn on 2026-12-10, including the three readings
it raised: the marginalia box appears only after a track is picked; the per-track placeholder
wording; and on the viewer's own board, a summed mark on their box while others' peers are lines.

## Noticed, not fixed

- Nothing beyond the stale gold above, which the ranking item now owns.
