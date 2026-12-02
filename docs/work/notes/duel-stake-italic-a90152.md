# Propose Duel: the stake cards you tap name their asset in italic

## What changed and why

- `frontend/src/lib/components/plans/duel/BoutsPhase.svelte`, `remainingCell`: your own playable
  stake cards were `OptionCard`s with `title={v.name}`, so their names were upright beside the
  italic names of the opponent's stakes. The card's title is now a snippet rendering
  `<AssetName name={v.name} />`. `OptionCard` already took `string | Snippet` for its title.
  The card is a button that names an asset, so the name is italic (owner ruling, 2026-12-01).
- This is the only `OptionCard` on the bouts screen, and its title was the only string naming an
  asset, so nothing else in `BoutsPhase.svelte` changed. Nothing outside the duel changed.
- The colour rules were not touched: `.asset-name` sets only the italic and inherits colour, so
  the picked gold border, the unpicked card and a faint (locked) card all reach the italic name
  through the card's own text colour. Measured in the browser, see below.
- `frontend/tests/e2e/propose_duel.spec.ts`: one assertion added in the bouts step that the
  pickable stake card holds an `em.asset-name`. On `main` the card had no `<em>`, so this would
  have failed there.
- The names-in-strings guards (`namesInStrings*.test.ts`) pass unchanged, so they are not edited.
- Tracker: the item file `docs/work/next/duel-stake-names-italic.md` is deleted.

## How it was verified

Against this worktree's own code, not `main`:

- `make check-fast`: passes (svelte-check 0 errors / 0 warnings; Vitest 149 files, 3017 tests;
  guard tests; tracker check).
- `npx playwright test tests/e2e/propose_duel` against a worktree server (`./server` built with
  `make build`, `UNEASY_DEV=1`, port 8187, private database `uneasy_claude_duel_stake_italic_a90152`,
  `E2E_BASE_URL=http://localhost:8187`): **12 of 12 passed**, including the new assertion.
- Before and after, at 375px, same seeded duel shape (two stakes each, bout 1 open), read by
  three viewers: the declarer (alice), the responder (bob, after alice declares), and a bystander
  (carol). Computed `font-style` and `color` read from the DOM for every stake title:
  - Before: alice's own cards `normal` (no `<em>`), bob's stakes `italic`. Bob's cards `normal`.
  - After: every stake title `italic`, `em.asset-name`. Colours unchanged per state: the card
    text colour is inherited from the card, so the picked, unpicked and faint looks keep their
    colour (picked and unpicked `rgb(232,228,217)`; bystander's faint copy `rgb(153,150,137)`
    on the name and the same on the card).
  - The picked look (gold border, no tick) is unchanged in the screenshots.
- The shot composite (before left, after right, six panels) is in the session's scratchpad; the
  PR body carries the screenshots. Dice values differ between the before and after runs (they are
  server-rolled), so compare the italic and the border, not the numbers.
- Not run: the full Go integration suite (`make test-integration`), since the change touches only
  frontend code. Not run: the e2e specs `clandestinely_liaise`, `seek_answers` and `make_demands`,
  which mention "Bout" or "Propose Duel" in their own text. I did not check whether they open the
  bouts screen.

## Behaviour changes to look at before merging

- Only the look of the stake cards changes: the name is italic. The accessible name and the click
  behaviour are the same, so `.stake-line.pick` and the `Declare` / `Respond` flow are unaffected.

## Open questions for the owner

- A bystander's copy of the bouts screen is drawn as the player whose turn it is (the responder),
  so a bystander sees that player's stake cards in the faint card look, and a greyed `Respond`
  button (`ProposeDuelPanel` → `BoutsPhase`'s `isMyTurn` reads `currentPlayerID`, which a
  watcher's copy sets to the actor). The item's brief calls this "a bystander's grey copy", so I
  left it. drive-plan's rule says non-actors should see neutral wording, not the actor's controls.
  If that rule applies here, it is a separate change.

## Noticed, not fixed

- A bystander's copy of the bouts screen shows the responder's controls (the open question above).
  Not changed: it is outside the brief, and the owner's answer decides it.
