---
title: "The Prologue's off-turn \"needs marginalia\" row wears the note sheet"
order: 75
---

The owner ruled on 2026-12-08 (private decisions file, the bullet after "The notice marks are signed
off"). The Prologue's off-turn row, "N of your assets need marginalia / Fill them in while you wait"
(`frontend/src/lib/components/phases/PrologueView.svelte:1030`), takes the **note sheet**,
`LogMark family="marginalia"`, as its glyph.

It is the only live `ChecklistRow` with no glyph. Every other one passes `glyph`, and the remaining
glyphless rows are demos in `routes/dev/styleguide/+page.svelte`.

**Not the tear.** The Closing stage's "Shore up at-risk assets" row counts the same assets and wears
the tear (`phases/prologue/ClosingStage.svelte`, `tearGlyph`, around :272). But this row is an
invitation to fill notes while waiting, and the owner doesn't want players confronted with the danger
at that point. Leave the Closing row as it is.

**Build:**
- Give the row a `glyph` snippet drawing `LogMark family="marginalia"` in a 16px box.
  `ClosingStage.svelte`'s `tearGlyph` snippet and its `.tear-mark` box show how: LogMark fills
  whatever box it is given, and 16px matches the other rows' marks. Check the class name you choose
  isn't already a global one (grep `shared/*.css`).
- In `docs/STYLE_GUIDE.md`, add one clause to the `ChecklistRow.svelte` component row (around :810):
  every live row carries a glyph.

**Wait for #389 to merge** (prologue tile IDs), which also edits `PrologueView.svelte`.

**Test:** a render test that the off-turn row draws the note mark. Show it failing without the
change.

**Screens at 375px, before and after:** the Prologue from an off-turn player with an asset that
needs marginalia (one tear from destruction, an empty slot). Run the e2e specs `make pr-precheck`
lists for `PrologueView`.
