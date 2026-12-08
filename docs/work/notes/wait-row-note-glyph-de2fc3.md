# Prologue off-turn marginalia row wears the note sheet — hand-over note

Item: `next/prologue-wait-row-note-glyph.md` (deleted in this PR). Owner ruling of 2026-12-08:
the off-turn "N of your assets need marginalia / Fill them in while you wait" row is an
invitation, so it wears the note sheet (`LogMark family="marginalia"`), not the tear the Closing
stage's at-risk row wears.

## What changed and why

- **New `phases/prologue/MarginaliaRow.svelte`.** The row moved out of `PrologueView.svelte` into
  its own component, with a `count` prop and an `onOpen` callback. The item asked for a glyph
  snippet inside `PrologueView`, but that row only mounts after `PrologueView`'s `onMount` fetch
  sets `activePlayerID`, and `svelte/server` never runs effects. So a server render of
  `PrologueView` can never reach the row, and the render test needs a component of its own.
  The markup is unchanged: `ChecklistRow` is rendered directly, with no wrapper element.
- **The glyph.** A `noteGlyph` snippet draws `LogMark family="marginalia"` in a 16px
  `.marginalia-mark` box, the same shape as `ClosingStage`'s `tearGlyph` / `.tear-mark`. The box
  class name was grepped against `shared/*.css` and `app.css`; nothing global uses it.
- **`PrologueView.svelte`** now renders `<MarginaliaRow count={myAtRiskCount} onOpen={...} />` in
  place of the inline `ChecklistRow`. Its import of `ChecklistRow` is gone (it had no other use).
- **`docs/STYLE_GUIDE.md`**, the `ChecklistRow.svelte` row: one clause, "every live row carries a
  `glyph`". The glyphless rows are the styleguide route's demos only (checked by grep: every
  `ChecklistRow` in the app passes `glyph`).
- **Closing stage untouched.** "Shore up at-risk assets" and its tear are as they were.

## How it was verified

Against this branch's code, in this worktree:
- **Test bites.** `phases/prologue/MarginaliaRow.test.ts` (svelte/server `render()`, three cases).
  Run against the glyphless row, the note-sheet case fails. Run with the glyph swapped to
  `family="tear"`, both the note-sheet case and the not-tear case fail. Restored: 3/3 pass.
- `make check-fast`: passes (190 files, 3988 tests, lint, svelte-check). Its first run failed on
  Prettier in the new test file; fixed by `prettier --write`, then re-run green.
- `make test-integration` on a private database (`uneasy_claude_wait_row_note_glyph_de2fc3_int`):
  passes (exit 0; the whole `make test-integration` suite).
- **e2e against this worktree's own server** (`:8192`, private database
  `uneasy_claude_wait_row_note_glyph_de2fc3`, `E2E_BASE_URL=http://localhost:8192`):
  `tests/e2e/start_prologue.spec.ts` and `tests/e2e/prologue_screens.spec.ts`, 6/6 passed. These
  are the specs `pr-precheck` maps to `PrologueView` (the first names it) plus the one that drives
  this row (its alice-sees-the-row assertion at line 148).
- **375px before/after.** Game 1 on the private database: three players, the Prologue started,
  four claims (the e2e spec's sequence), so bob is up and alice is off-turn holding two assets
  with one note each and empty slots. Before is a build of `origin/main` (detached worktree in the
  session scratchpad) on `:8193`; after is this branch on `:8192`. Both served the same database.
  Screens, alice's own view, in `/private/tmp/claude-501/s/466261011508/scratchpad/shots/`:
  `before-alice-off-turn.png` (no glyph on the row) and `after-alice-off-turn.png` (note sheet at
  the row's left edge. The title and subtitle move right by the glyph's width, as on every other
  glyph row; the rest of the screen is unchanged.

Not run: `make test-e2e` on the full suite; only the two specs above. The other specs that mention
marginalia (`asset_new_dot`, `retinue_pieces`) do not drive this row. The Closing stage's tear row
and every other row are unchanged, so no screen was re-checked for them.

## Behaviour changes to look at before merging

- The off-turn row shows a note-sheet glyph where it had none. Nothing else changes: same title,
  subtitle, arrow, tap target, and the same gating (`!isMyTurn && activePlayerID != null &&
  myAtRiskCount > 0 && justClaimed == null`).

## Open questions for the owner

None. The ruling covered the mark. The extraction into `MarginaliaRow.svelte` is a structural
choice forced by the render test (above), not a design call.

## Noticed, not fixed

- `ClosingStage.svelte` and this row now each carry a 16px box class for a LogMark. Worth a shared
  helper only if a third one appears.
- `routes/dev/styleguide/+page.svelte` has glyphless `ChecklistRow` demos on purpose; they are the
  only rows the new style-guide clause does not cover.
