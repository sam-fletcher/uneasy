# Design board: preparing a plan (2026-11-29)

One design session with the owner, on the private canvas page `r10`, in three rounds. The rulings
are in the private decisions file ("Screen anatomy" → "Preparing a plan"), never here.

## What was settled

- The card grid becomes twelve disclosure rows in three tracks, with the delay or the reason a plan
  can't be picked beside the chevron, the description and the form inside the open row, and opening
  a row as the pick (no tick, no frame). Refresh is a section of its own.
- A rank mark per row says what preparing that plan does to your own rank at the next update
  (↑, ↓, `=` for a fall it stops). The owner drew the line there: no forecast in the row, no effect
  on other players, no "if you skip it" text. A › row leads to a Projected rankings panel instead.
- Watchers get a 1:1 copy and can open other rows to read them.

## What's next

- **`next/redesign-plan-preparation`:** the build, after the "someone else's pick" build merges.
- **`next/public-record-rankings-panels`:** Current and Projected rankings on the Public Record.
- **Question:** `how-planning-works-explainer`. The column headings were settled in the session
  (track names centred between rules, RANK and DELAY on Power's line).

## For the next session

- The boards' mock game is computed, not drawn: `design/rounds/r10.py` in the private folder holds
  a small copy of the ranking update (`simulate`) that produced every mark. Reuse it for the
  rankings panels' board.
- `plan-eligibility` answers for the player asking. The watcher's 1:1 copy needs the focus
  player's eligibility, which the build has to add.
- Falling through only happens at the delay vote of Make War or Clandestinely Liaise, past row 13;
  that's why ATTEMPTED is accurate.
