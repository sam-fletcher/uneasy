# Help panel redraw (`help-panel-redraw`)

Branch `claude/help-panel-redraw-b98540`. The item was ruled by the owner on 2026-12-03/04 (round 19,
Help pass); it is deleted in this PR.

## What changed and why

Help now explains the game, not the app, and every example is the app's own component fed made-up data.

- **`HelpContent.svelte`**, all six tabs rewritten to the owner's words (kept verbatim; the Plans copy
  agrees with `PrepareHelp.svelte`).
  - **Goal:** "Play at any pace:" above the two boxes, nothing after them.
  - **Public Record:** a 100px timeline drawn from the record's own marks: hairline rows, the engrailed
    line with `LogMark` "ranking" after rows 4, 8 and 12, and the Shake-Up burst. It is now HTML at real
    size (it was a scaled SVG), so the numbers share the screen's text sizes.
  - **Rankings:** `DifficultyPiece` fed a made-up `DifficultyView` (You, Power rank 2, easy end,
    difficulty 2). The two old figures are gone.
  - **Plans:** the new words; cells are as tall as their words (the 48px floor and the equal-height
    rows are gone).
  - **Assets:** four one-line types, then one shut `AssetCardSelectable` (peer, main character,
    leveraged, 1 known and 2 hidden secrets, 3 notes), and a legend in the card's own order, then the
    crown and the tear.
  - **Dice:** the owner's two paragraphs, the story in player colours (`PlayerName`), then real
    `DieTile`s under For and Against, then the roll's own line via `FinishedStep`.
  - **Feedback row** moved inside the scrolling `.body`, after each tab; "Send feedback" is now the
    main (filled) button. `.help`'s height rule is unchanged; the gap under the tabs is 24px.
- **`helpExamples.ts`** (new): the made-up data (Alice, Bob and You in seats 1–3, so their colours come
  from `playerColor`). Complete `Asset`, `Player` and `DifficultyView` objects, no casts.
- **`app.css`:** deleted `--color-chip-green-bg`, `--color-chip-red-bg` and `--green-950` / `--red-950`
  (`git grep` found no other use). `STYLE_GUIDE.md` named `--red-950` as an example, now `--red-500`; its
  one-main-button line and the rank-strip row were updated to match Help.
- **Tab scroll reset (small addition):** the scrolling body kept its place across a tab change, so tapping
  Dice from the end of Assets landed mid-page. Each tab now starts at its top.
- **`tab` prop (small addition):** `HelpContent` takes an optional initial tab (default Goal) so the unit
  tests render each tab through `svelte/server`.

## How it was verified

Against this worktree's own build, on a private server (`:8171`) and database:

- `make check-fast`: passes (lint, Go unit, svelte-check, Vitest, tracker check).
- New `HelpContent.test.ts` (19 tests): no "status" anywhere (rendered and in the source); feedback row
  last in every tab, filled button; height rule unchanged; Goal ends at the second box; record marks in
  order (a divider after rows 4, 8 and 12 only); Rankings piece read through `pieceTestKit` (rank 2, easy end, stop 2);
  Assets rows, one shut card with the right marks, legend order; Dice faces under For/Against, cancelled
  die first, Bob's dice plain, no pip SVG, names in the three seat colours, "You" Lavender. The worked
  examples are asserted against the game (survivors 1 and 6 = 2 distinct against 3, a Mar). Bit check:
  re-adding "status" and the secondary button each failed the matching tests, then restored.
- e2e against `:8171`: `back_dismiss`, `sheet_swipe`, `table_shell`, `rankings_sheet`: all pass (see below
  for the one edit).
- Screenshots at 375×812, before (main, `:8090`) and after, all six tabs scrolled to the end; Assets and
  Dice also at their top. No console errors.

Not run: `make test-integration` (no Go, API or migration change); a second player (Help is the same for
everyone); desktop widths beyond what `table_shell` exercises.

## Behaviour changes to look at before merging

- `tests/e2e/sheet_swipe.spec.ts`, "Help's own scrolling tab panel": it relied on Goal overflowing by more
  than 100px. Goal now fits, so the test opens Assets (the long tab) first. Outside the brief's file list,
  but the change is what makes it necessary.
- Tabs that now fit on one screen at 375×812: Goal, Public Record, Rankings. Plans, Assets and Dice scroll
  (Assets is the accepted one; Dice by about 75px and Plans by about 130px at 375×812).
- The Make/Mar word on the Dice tab is a local `.roll-word` (small capitals, danger red), not the shared
  `.status-word`: the item bans the word "status" anywhere in the file, and the class name and the
  `statusText.css` import both contain it. So the recipe is written twice (also the asset type names).
- The legend's wording is the old legend's, trimmed; the count line ("How many marginalia the asset still has.")
  is mine. Say if you want different words.

## Open questions for the owner

- Is a local copy of the small-capitals recipe acceptable, or should `.status-word` be renamed to something
  Help may import (a shared outcome/label class)? Renaming touches many files, so I left it.
- The shut example card is `inert` (a picture, not a control). The cost is that a screen reader skips it and
  reads the legend instead. Say if you would rather it open when tapped.

## Noticed, not fixed

- `DifficultyPiece`'s screen-reader summary reads "You's Power rank is 2": `screenPlayerID` (passed) only
  changes the gap words ("you"), not the summary, so the made-up player's name is spliced in like any name.
  Left as is; a real piece says the player's own name.
- `rankStrip.css` / `.rank-strip-labelled` are used only by the retinue now; `.m-tile` only by the Shake-Up.
  Their comments, the style guide and `retinuePieces.test.ts` no longer name Help.
