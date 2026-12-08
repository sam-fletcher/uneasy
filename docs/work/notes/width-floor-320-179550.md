# Width floor: 360 to 440 promised, 320 reflow only

## What changed and why

The style guide said "344 (foldable covers) must not break", and sessions read
that as a design width: every layout promise held at 344 too, so a tile name
could not wrap at 344. The owner meant only that the page must not break. The
foldable reason is also stale (the Fold 5 cover was 344 CSS px; newer covers
are about 412 or wider). The owner ruled on 2026-12-08, recorded in the private
decisions file under Foundations ("Below 360 a screen only has to reflow"):

- Every layout promise (one line, one height, side by side) holds from 360 to 440.
- Below 360, down to 320 (WCAG 1.4.10's reflow width, which also covers a 360px
  phone with screen zoom turned up), the only promise is that nothing scrolls
  sideways, nothing is cut off and every control works. Wrapping and taller rows
  are fine there.

This PR is docs and tests only; no product behaviour changes.

- `docs/STYLE_GUIDE.md`: the "344 must not break" bullet is replaced by the
  ruling above, plus one sentence that widths are screen widths unless marked
  "content box" (the play content box is a column minus 8px each side, so a 360
  screen gives a 344 content box). The one-tile-height line now says 360 to 440.
- `frontend/tests/e2e/prologue_screens.spec.ts`: the one-tile-height loop runs at
  `[360, 456]` (was 344). The long-claimer cut assertion now keys on 360 (the
  narrowest width in the loop) rather than 344. A new test, "the tile grids below
  360 only reflow", runs at 320 and asserts only that the document does not
  scroll sideways and every `.choice-btn` lies inside its `.tile-grid`
  horizontally. It asserts no tile heights.
- `frontend/tests/e2e/profile_tables.spec.ts`: the no-sideways-scroll check runs
  at 320 (was 344); its title now names 320 as the WCAG reflow width.
- Comments only: `frontend/src/lib/textLimits.ts` and `handler/helpers.go` keep
  their 236px measurements and now say "a 344px screen, below the 360 band"
  instead of "a floor that must not break".
- Comment only: `frontend/src/lib/components/phases/PrologueView.svelte` (the
  tile-grid comment) said "From 344 to 440 every name and both slots fit on one
  line". It is the same layout promise as the style guide line, so it now says
  360. Not in the brief; see below.

## Comment fixes after review (comments only, no code or assertions)

The peer review asked for these; each one restates a 344 measurement against a 360 screen:

- `shared/pieces.test.ts` and `plans/war/WarStatus.svelte`: "344px" is now "the 344px content box of a 360 screen". The numbers are unchanged.
- `phases/PrologueView.svelte`, tile padding: at 360 a tile is 160px, so 142px is left inside at 8px (134 at 12px). Two POW take slots (65px each) need 131px, so 8px leaves 11px to spare where 12px would leave 3. The 344 measurement of 134px is gone.
- `phases/PrologueView.svelte`, slot halves: measured at 360 they are 71px each (was 67px at 344). The widest slot, a POW with its holder's shape, is 65px.
- `game/examples_length_test.go` and `SuggestionPicker.svelte`: the old "300px content box, ~206px" and the 11px floor are replaced. At 360 the asset step's example box is 258px, inside the 344px play content box. The two widest pool entries (34 and 33 characters) measure 219px and 223px at the full 14px. The floor is 12px (`MIN_PX`). `maxExampleLen = 34` is unchanged and now has room to spare.
- `handler/helpers.go`: the paragraph is rewrapped to about 80 columns.

The peer's suggested reason for the 8px padding ("The Favored Heir" fits with about 0.4px to spare) does not match the measurement. On main the tile reads "Favored Heir" and its line is 110px in a 142px box (32px spare at 8px). The longest name at 360 is "A Place Far Away" at 125px (17px spare). The comment gives the two-slots reason instead.

## How it was verified

Against this worktree's own code, not the containers:

- `make check-fast`: passed (golangci-lint 0 issues, vet, deadcode, go test,
  svelte-check 0 errors, eslint + knip, prettier, Vitest 189 files / 3931 tests,
  hook tests, tracker check, actionlint, zizmor, ruff). Prettier flagged the
  prologue spec on the first run; formatted with `prettier --write`.
- `make test-integration` on the private database `uneasy_claude_width_floor_320_179550`:
  passed, all packages.
- e2e: `make build`, then the worktree server on `:8192` with the private
  database. `E2E_BASE_URL=http://localhost:8192 npx playwright test
  tests/e2e/prologue_screens.spec.ts tests/e2e/profile_tables.spec.ts`: 12 of 12
  passed. The 320 checks pass on the real layout.
- Bite checks (edits undone, then restored):
  - Prologue 320 test: forcing `.choice-btn { min-width: 330px !important }` at
    320 fails with "tiles outside their grid at 320" (38 tiles). The first
    attempt without `!important` did not bite: the app's scoped rule wins on
    specificity, so the forced width never applied.
  - Profile 320 test: forcing `body { min-width: 420px !important }` fails the
    overflow assertion (`Expected <= 0, Received 100`).
  - The 360 cut assertion passes at 360 (the long claimer's name overflows the
    tile there too).

No UI was changed, so no screenshots.

Not run: the full e2e suite and the nightly suite. Only the two specs that cover
the touched assertions ran.

## Behaviour changes to look at before merging

None in product code. The test suite now asserts a 320 reflow check (no
sideways scroll, no tile outside its grid) on the prologue tile grids, and
the profile page's no-sideways-scroll check runs at 320.

## Open questions for the owner

- None raised by this change. The ruling it implements is already recorded.

## Noticed, not fixed

- `git grep -w 344` now shows only the content-box row and its clarifying sentence in the style guide, the 344px measurements in the `textLimits.ts` and `helpers.go` comments, and two numeric assertions in `shared/pieces.test.ts`. The `AssetTypeIcon` path and the binary `share-image.png` match by accident.
- `make check-fast` prints `handler/push_notifications.go:311:6: unreachable
  func: reminderBodyFor` from deadcode. It is on `main` too and does not fail
  the target, so I did not touch it.
