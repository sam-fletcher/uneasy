# Tracker: truths on the Rumors tab, and centred main buttons

## What changed and why

Two more rulings from the "Laws, rumours and tones while writing" design
board, made after #469 merged. Both are in the private decisions file under
Screen anatomy.

- **Seek Answers' truths join the Rumors tab, marked TRUTH.** That includes
  truthful answers. Today a truth is only a log line in its plan's chat
  thread, so nothing gathers the truths a new truth must not contradict.
  Build item `truths-on-rumors`, after `record-peek`, because the card
  follows the tab.
- **A Play step's final main button is centred.** This settles the question
  `main-button-placement`, which this branch deletes. Build item
  `centre-main-buttons`.

The board also widened which fields get the "Laws, rumors and tones" link:
any field that states a new fact later play must keep to. That adds Seek
Answers' truth and answer and a scene's situation, but not the scene's line
for the record. The `record-peek` build session was told directly. Its PR
deletes `record-peek.md`, so this branch doesn't edit that file.

## How it was verified

- The board's shots of Seek Answers and a scene come from dev games on the
  main checkout's stack, at 375px (canvas page p6).
- Where truths live was read from the code: `declared_truths` and
  `answered_questions` in the plan's `resolution_data`, and the public log
  lines in `handler/plan_seek_answers_routes.go`.
- `make tracker-check` passes.

## Behaviour changes to look at before merging

None. Tracker files only.

## Open questions for the owner

- `docs/work/questions/seek-preroll-learned-truth.md`: is the pre-roll's
  "one thing you've learned" a truth known to the table?

## Noticed, not fixed

- None.
