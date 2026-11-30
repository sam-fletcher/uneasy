# Hand-over: four stale e2e specs on main

Branch `claude/gallant-dubinsky-53b98b`. Found while verifying #170 on
2026-11-30: four Playwright e2e tests failed on `main`.

## What changed and why

Both groups were **stale tests**, not app regressions. The app behaves as its
rulings and the style guide now say; the specs still asked for the old shape.

- **`sheet_swipe.spec.ts` — "Help's own scrolling tab panel is protected like
  the sheet body".** It looked for `.help.panel .body`. Commit `17e75680`
  (merged as #154, 2026-11-29) removed `HelpContent`'s inline "panel" mode,
  so the `panel` class no longer exists; Help is always the sheet's own
  content. The phone rule that gives `.help` a fixed height and makes `.body`
  the scroller is still there. The selector is now `.help .body`, and a
  comment says why. The drag-protection assertions are unchanged.

- **`styleguide.spec.ts` — three chip tests** ("a selected chip keeps its
  bright gold border…", "an unselected chip lightens its border…", "choosing a
  chip never resizes it"). They used `getByRole('button', { name: 'Aid' })`
  and the same for `Interfere`. Commit `a2053580` (merged as #156,
  2026-11-29) added the watcher's `theirs` specimens to the Chips section,
  with the same labels, so each name matched two buttons and Playwright
  refused to pick one. A `pressable()` helper now excludes `.chip.theirs`.
  The colour and size assertions are unchanged; they pass against the real
  painted values. The fourth chip test, "a chosen chip that is locked…", was
  already passing and was left alone.

- **Not caused by #163.** #163 (`fa71a529`) deleted retired tokens,
  `PhaseBadge` and `RowPill`, and the guard marker. The tokens these tests
  read (`--color-you`, `--color-border-control`, `--color-border-control-hover`,
  `--color-text-faint`) are still defined in `app.css`, and neither spec
  touches the deleted components.

- **Tracker:** `docs/work/next/nightly-e2e-has-an-owner.md` (order 220). The
  nightly e2e has been red since 2026-11-27 and nothing acts on its issue
  (see "Open questions").

## How it was verified

Against this worktree's own server (`make build`, `UNEASY_DEV=1`, port 8137,
private database `uneasy_claude_gallant_dubinsky_53b98b`). Not against `:8090`
or `main`.

- **Before the edit:** `sheet_swipe.spec.ts` and `styleguide.spec.ts`: 4 of 9
  failed, with the errors above.
- **After the edit:** the same two specs, 9 of 9 passed.
- **Full e2e suite, once:** `npx playwright test` with
  `E2E_BASE_URL=http://localhost:8137`: **272 passed, 0 failed**, exit 0
  (4.7 min). Lines with "failed" in their test names are passing tests.
- `make check-fast`: exit 0 (Vitest 2712 passed; `tracker --check` passed).
- `make test-integration` on the private database: exit 0.
- **Not done:** a mutation check that the sheet test bites against a
  body-only check. It is a selector update to an existing test, not a new
  test, so I did not undo the drag code to watch it fail.

## Behaviour changes to look at before merging

None in the app. The changes are test code, a comment, and one tracker file.

## Open questions for the owner

- **Who acts on a red nightly?** The nightly ran red on 2026-11-27, 28, 29
  and 30. Issue #131 (`nightly-e2e`) has four comments and no fix. The
  `checkbox.spec.ts` surrender test failed on the first three nights and passed
  on the 30th; I did not check why. Tracker item: `nightly-e2e-has-an-owner.md`.
- The owner ruled on 2026-11-26 that e2e stays nightly-only and does not gate
  PRs. This branch does not reopen that.

## Noticed, not fixed

- **Did the gap let these through?** Yes, in two steps. The PR gate does not
  run e2e, by design. #154's body says "Not run: … e2e specs". #156 ran 16
  specs, but not `styleguide.spec.ts`, though it changed `Chip.svelte`,
  `chip.css` and the styleguide page. The nightly then caught the breaks on
  its first run after #154 (17:50Z) and #156 (20:49Z) merged: the run at
  2026-11-30 19:12Z. The 11-29 run (15:33Z) was before both merges.
- Issue #131's body lists only `retinue_pieces`, from an earlier night. Its
  comments name the current failures. Left alone; the owner can close it once
  the nightly is green.
- The nightly log showed `fixtures.spec.ts` lines marked ✘. Locally all 272
  passed, so those were probably tests of the fixture's own failure paths
  rather than real failures. I did not confirm this in the CI run.
