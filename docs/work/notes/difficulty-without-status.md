# Design board: difficulty without "status"

Branch `claude/difficulty-without-status`. It started as read-only analysis for the coordinator ("what
if status, rank's twin, left the UI?") and became a design board with the owner on the private canvas,
page `r20`, rows 1–9. It adds tracker files only, with no product code.

## What it was about

The Retinue shows six numbers at its top, Rank and Status for each track, which can daunt a new
player. Status is always 6 − rank and is never stored, so hiding it changes no outcome. The owner's
rule: if the UI uses a game word anywhere, it explains it, so "status" goes everywhere or nowhere. It
goes. The order rules (first focus player, duel initiative, Shake-Up turns) are said by rank. What's
left is how a difficulty explains itself, plus the duel's stake limit.

## Rulings (recorded in the private decisions file, "Screen anatomy" → "Difficulty without status")

- Status leaves the UI; no ordinals (dummy ranks); no "a lower rank is better".
- The difficulty piece is two labelled lines. RANK is a thin line the rank fills in the player's colour
  from the easy end (difficulty = rank) or the hard end (difficulty = 6 − rank), with a chip at the stop
  (shape, track code, rank). DIFFICULTY is 1–6 under it, with the difficulty large.
- A difficulty that something moves off the rank's stop gets a ring on the stop and an orange bracket to
  the real number. The words under the bracket start "+X" or "−X" and repeat neither the number nor the
  track.
- Choosing a target is a vertical list; only the chosen row opens to the full piece.
- The rank chip is the one way to show a rank outside a roll too: the Retinue strip becomes three
  chips, and the duel's stake limit reads "Your ◆ EST 2 lets you stake up to 5 assets."

The rejected options (a ladder, an upright meter, a thick fill, a split bar, die faces, a shared
scale, and others) are listed with reasons in the decision record.

## Tracker changes

- Added `next/difficulty-piece.md` (Sonnet) and `next/rank-chip-outside-rolls.md` (Haiku, after the
  first).
- No question files were answered. Two existing items touch this: `plan-watcher-leftovers` (where Host
  Festivity's meter sits, still open) and `help-panel-polish` (the Help Rankings tab). Both new items
  point at them.

## Open for the owner

Nothing. Spread Rumors' asset choice was drawn and ruled in a last pass (row 10): the same vertical
list as the target picker, the main character's star making the turn-round legible. Every closed row
is the full chip then "Diff. X".

## Left behind

Round files `design/rounds/r20.py` … `r20e.py` in the private folder (they draw page `r20`).
