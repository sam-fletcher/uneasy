---
title: "A preparation note that fits on one row should keep its line breaks"
order: 356
---

The owner's ruling (2026-12-03, DECISIONS, "Finished lines that run long"): a player's words keep their line breaks
wherever their whole text is shown, and only a one-line, cut-off summary runs them together. A finished preparation
line that is cut keeps them once opened. A note short enough to fit runs its breaks together, though its whole text
is on screen, so the ruling covers it.

The catch: the same block says a finished step is always one line. So a note with a break in it should count as cut:
one line with a chevron, opening to the note with its breaks. A note with no break stays plain. That reading is the
coordinator's, so show both states at 375px in the PR.

Where: `plans/shared/FinishedStep.svelte` (what makes a line open) and `plans/ResolvingCard.svelte` (the
`.prep-notes` rule).
