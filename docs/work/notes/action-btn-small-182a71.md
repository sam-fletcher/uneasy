# Retire `.action-btn.small`

## What changed and why

- The three `.action-btn.small` buttons in the prologue's closing stage
  (`ClosingStage.svelte`: "Save name", "Create peer", "Open Retinue") now use
  the normal `.action-btn secondary`, so they take the 44px touch floor.
- `.action-btn.small` is deleted from `shared/actionButton.css`, and its use in
  the `/dev/styleguide` page is deleted with it (the page sampled it as a
  "legacy" cell).
- `docs/STYLE_GUIDE.md` (Buttons) loses the sentence about the small button and
  says there is no smaller button.
- The item file `docs/work/next/action-btn-small.md` is deleted.
- Not touched: the closing stage's at-risk count and its wording (a design board
  is reconsidering the at-risk mark).

## How it was verified

Against this worktree's own code:

- `make check-fast`: passes (svelte-check 0 errors, Vitest 139 files / 2812
  tests, guard hooks, tracker check).
- `make test-integration` on a private database
  (`uneasy_claude_action_btn_small_182a71`, dropped afterwards): passes. No Go
  code changed, so this is a regression check only.
- e2e, against the worktree's own server on port 8170 (`E2E_BASE_URL`):
  `tests/e2e/prologue_screens.spec.ts` (3 tests, incl. the closing test) and
  `tests/e2e/public_record.spec.ts` (8 tests, the closing-state seed): 11 of 11
  pass.
- 375px screenshots, before and after, of the closing stage as alice, with
  "The Monarch" picked and a seed with blank assets (so "Create peer" and
  "Open Retinue" both show). Before: the buttons are 36px; after: 44px.

Not run: the e2e suite as a whole, and the "Save name" button. That button only
shows when the main character is unnamed, and neither seeded state had that, so
it was not screenshotted. It takes the same class change, so it is covered by
the CSS rule, not by a look.

Check the `.item-form` row (the "Save name" button next to the name field) in a
state with an unnamed main character, if anyone changes it.

## Behaviour changes to look at before merging

- The three buttons are taller (44px, up from 36px) and their text is at body
  size, not small. The closing stage gets a little longer on a phone.
- No copy, logic, or at-risk changes.

## Open questions for the owner

None.

## Noticed, not fixed

- None.
