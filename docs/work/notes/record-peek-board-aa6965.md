# Design board: laws, rumours and tones while writing

## What changed and why

A playtester asked to see the table's laws, rumours and tones while writing new
laws, rumours and marginalia. The owner ran a design board on it (five passes,
on its own page of the private design canvas). The rulings are in the private
decisions file under Screen anatomy, "Laws, rumors and tones while writing".

The owner started from a 44px glyph button that opens a peek. Over the passes
they turned that down, and then four quieter versions of it. The ruling is a
small link, "Laws, rumors and tones", at the label size, under each field
that writes a law, a rumour or a marginalia. It opens one peek holding all
three lists, using the asset-peek machinery.

This branch adds:

- `docs/work/next/record-peek.md`, the build item;
- `docs/work/questions/main-button-placement.md`, an owner question;
- this note.

It writes no code. No tracker question was filed for this board, so none is
deleted.

## How it was verified

- The board's shots are real screens at 375px, with the link and card drawn
  onto them by a script, from dev games on the main checkout's stack.
- The build item's field list was checked against the code. The
  coordinator's review added the fields the board had missed.
- `make tracker` lists the new item and question.

## Behaviour changes to look at before merging

None. Nothing that runs changes.

## Open questions for the owner

- `docs/work/questions/main-button-placement.md`: should a lone main button
  sit in the same place on every screen? You raised it while placing the
  link. Nothing was ruled.

## Noticed, not fixed

- **The style guide's touch-target lines are out of step.** They still call
  an asset name "the one exemption" from 44px, though the "?" marks have
  been one since 2026-12-11. The build item asks the builder to reword all
  three places when this link adds a third exemption.
