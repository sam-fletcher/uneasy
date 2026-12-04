# Design board: the Help panel (round 19, its Help half)

A design session: no product code. It ran the Help board with the owner from 2026-12-02 to 2026-12-04,
on the private canvas's `r19help` page (one packed artboard, `R19H-help`).

## What was ruled

The owner's rulings are recorded in the private DECISIONS under "The Help panel". In short:

- Help explains the game, not the app.
- Its examples are the app's own components fed made-up data (Alice, Bob and You).
- A die that is a game piece is always `DieTile`.
- "Send feedback" scrolls with each tab as a main button.
- Help keeps today's height.
- Each tab has new words.
- Your own retinue gains a "Reminders are off. Enable in your Profile ›" row in place of Goal's
  notifications line.

## Tracker

- Deleted `help-panel-polish` (this board was its design half) and `help-dice-fills` (settled: no tint,
  `DieTile`).
- Added `help-panel-redraw` and `retinue-own-reminders-row`. They touch different files, so they can
  run in parallel with each other and with other work. `help-panel-redraw` is one writer on
  `HelpContent.svelte`.
- The round-20 "status" item already took "status" out of Help's Rankings tab. The redraw replaces that
  tab's strip with the difficulty piece and keeps "status" out.

## Things found on the way

- Fitting every tab on screen was measured against a 390×664 phone in Safari (257px of text) and
  375×812 (354px). The owner judged the smallest phone in Safari not worth aiming at, so no squeeze
  (moving feedback into the title row, or Help filling its column) was taken.
- `HelpContent.svelte`'s comment on the record diagram cites an older ruling that the podium didn't read
  at that scale. The owner has now asked for the podium, and the redraw item says so.
- The coordinator's brief gave this note's path as `notes/claude/board-help-b8ba15.md`. It was first
  committed there, then moved to the work-session skill's form (the branch name's last part).
- The canvas hit its 512-file cap during this board. Deleting this round's earlier Help boards freed
  31 files, and it now holds 481.

## Open questions

None.
