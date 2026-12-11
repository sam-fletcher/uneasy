# Design board: concepts where they're met

A design session: no product code. It ran the "Concepts where they're met" board with the owner on
2026-12-11, on the board's own private canvas, in three passes (pages `p1`, `p2`, `p3`).

The trigger: a playtester didn't know what Power or Knowledge were, why they were creating places and
people, or whether marginalia were "little details" to keep adding, and hadn't noticed the Help button.

## What was ruled

Recorded in the private DECISIONS, Screen anatomy, "Concepts where they're met". In short:

- A small gold "?" beside an idea opens the Help sheet at the tab that answers it. Four to start: the
  choosing screen's first line (Rankings), "First marginalia" in the shared asset form, an open card's
  MARGINALIA, and the "Your Retinue" title (all Assets).
- A "?"'s tap box fills the space between its neighbours: at least 44px wide, never under 24px tall,
  covering no other control. That's an exception to the 44px rule for these marks only.
- Help, and only Help, may open over another sheet.
- No pointer or tour introducing the "?".
- Help's Rankings tab gains the three tracks' meanings, and its Assets tab opens on what a retinue is.
- An open card's MARGINALIA heading shows its count, "1/4".

Rejected along the way: explanation lines shown only in a player's first game, lines always shown,
tapping the word itself, a "?" that opens a line in place, a primer before the first claim, and Help
sentences on dice, breaking and taking (the Dice tab and the Assets legend already cover them).

## Tracker

- Added `help-tracks-and-retinue-words` (only `HelpContent.svelte`; small) and `help-question-marks`
  (the marks, the tap boxes, Help over sheets, the count). They touch different files, so they can
  run in parallel.

## Things found on the way

- `HelpContent` already accepts a `tab` prop, but `openHelp()` takes none, so nothing opens Help
  anywhere but Goal.
- The claim sheet is the only one of the asset form's ten uses that is a sheet.
- The Prologue's first screen shows the tracks only as POW · KNO · EST; the words appear on a tile's
  "+97 ESTEEM" and on the peer step's chips.
- Later, not asked: a "?" on the peer's "serves you in…" step (Rankings). If the next playtest shows
  players not tapping the marks, the one-time pointer drawn on the board can be added on its own.

## Open questions

None.
