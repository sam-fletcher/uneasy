---
title: "Prologue points 2: the numbers in an opened tile, and each category's +7"
order: 102
---

Part of the points design that replaces the ANY bidding (owner, 2026-12-10; private DECISIONS
"Simultaneous Prologue rounds" › "Points replace ANY: the screens"). Read it before starting.
**Can run in parallel with `prologue-points-peer-track.md`**: this item owns `PrologueView.svelte`
and the new `points.ts`; that one owns `TileSlot.svelte`, `choosing.ts` and the claim sheet.
Both items edit `frontend/tests/e2e/prologue_slots.spec.ts`, in separate hunks, which is fine;
put this item's new screen tests in their own `describe` blocks at the end of
`prologueScreens.test.ts`, or in a test file of their own, so neither edits the other's.
`prologue-points-ranking.md` comes after both.

## What changes for players

- **The grid stays as built:** each tile shows its glyphs and codes, no numbers.
- **An opened tile shows what each slot adds.** In each detail row, the right-hand side keeps
  the podium and puts the number before the track word, where the track word stood: "+94 ANY
  TRACK" (a heart), "+99 POWER", "+11 ALL TRACKS" or "+3 ALL TRACKS" (no asset), "+0 KNOWLEDGE"
  (a take in round 3 at two players). The plus says it is what the claim adds; the board shows
  totals. A take's row stays take blue on the left as now.
- **The ↑ goes** from the detail rows, with its comment: it was a projection, and a sealed
  track makes it unreliable.
- **Each category's title carries its own asset's +7:** "Titles +7 EST" is the recorded example;
  "Hailing From +7 POW" and "Laws & Rumors +7 KNO" follow it from the type-to-track table. The
  number and code are small and secondary beside the name, the track
  codes on the right as built. Every tile in a category brings the same type of asset, so it is
  said once. Each category's own asset feeds the one track its codes leave out.

## The numbers

A slot's number is what that slot alone scores on its track, for the viewer, in the open round:

- a card asset, made or taken: Ace 99, King 98, Queen 97, Jack 96;
- a peer (a heart), made or taken: Ace 95, King 94, Queen 93, Jack 92, on the track its holder
  will pick (so "ANY TRACK");
- a slot with no asset: 11 on every track when its card moved this round, 3 when the viewer
  already holds the card;
- at two players, a take in round 3 scores 0.

The tile's own +7, the 5 each asset costs, and round 3's lateness never sit on a slot. No screen
explains how a number is made.

## Where it lands

- **New:** `frontend/src/lib/prologue/points.ts`, a pure `slotPoints` (card, outcome, viewer,
  round, player count), with its cases in `game/testdata/prologue_slot_points_cases.json` read by
  a vitest table. `prologue-points-ranking.md` mirrors it in Go over the same cases and adds the
  totals beside it.
- `frontend/src/lib/components/phases/PrologueView.svelte`: the detail rows (`detail-track`,
  `rise` and the comment above them) and the category header (`sheet-header`,
  `sheetTrackProfile`). The type-to-track table for the +7 is the one in `choosing.ts`
  (`SUIT_MEANINGS`); read it, don't edit it (the other item owns that file).
- The tests that pin the detail rows: `frontend/tests/e2e/prologue_slots.spec.ts` (its
  `.detail-track` "any track" check, near line 146) and `prologue_screens.spec.ts`. No test pins
  the ↑ itself.

## Done when

- `slotPoints` covers every outcome (make, take, heart, both no-asset kinds, the two-player round
  3 take) at two to five players.
- The opened tile's rows show the number and word for each outcome, and no ↑ anywhere.
- The three category titles fit one line at 320px with the codes, the category's pips and the
  caret.
- `make check-fast` and the Prologue e2e specs pass.

## Screens to shoot at 375px

- The Titles category open with a tile selected: a take row and a make row.
- An opened tile with a heart and an ALL row (The Absolver), and one with "+3" (a card you hold).
- The three category titles collapsed, at 375 and at 320.
