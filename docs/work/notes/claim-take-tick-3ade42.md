# Hand-over: a take step wears a finished step's tick

## What changed and why

- `ClaimChoiceModal.svelte`: a take row (`section.step.take`) now carries the
  same `step-marker` square as a done step, ticked, and the section has the
  `done` class, so the existing `.step.done .step-marker` rule paints it. No
  second copy of the rule. The marker comes before the track code, which puts
  the take's title in the same column as its card neighbours' titles.
- Numbers stay positions. The Prologue column reads "✓ ✓ 3 4" once the asset
  step is done, where it read "✓ nothing 3 4" before.
- The take row stays a plain row: a `<section>`, no caret, no button, no
  `aria-expanded`. Its title keeps the main text colour.
- Ruling: 2026-12-01, a take is a finished step from the start (the item's
  "Why" section; the private decisions file under "Screen anatomy").
- `ClaimChoiceModal.test.ts` (new): source guards on the take row's markup and
  on the stylesheet (the tick comes first, one background rule for the marker,
  title colour, no button or expander in the take row).

## How it was verified

Against this worktree's own code, on a private database
(`uneasy_claude_claim_take_tick_3ade42`) and a server on port 8100:

- `make check-fast`: passed (3022 Vitest tests, Go lint and unit, tracker check).
- `make test-integration` on the private database: passed, every package `ok`.
- e2e against the worktree server (`E2E_BASE_URL=http://localhost:8100`):
  `tests/e2e/prologue_claim.spec.ts`, `tests/e2e/disclosure_rows.spec.ts`
  (it opens a claim's steps, the only e2e that clicks "Claim this tile") and
  `tests/e2e/prologue_screens.spec.ts`: 5 of 5 passed. No e2e spec asserts
  the ledger's markup; the new unit guard does.
- The guard bites: three mutations (take row without `done`; without the
  marker; a second background rule for the marker) each fail it; restored
  and passing.
- 375px, as the claimant (alice), before and after, opened one by one with a
  scripted Playwright run (not committed). Tile "Deep Inland" (asset, a
  take of bob's card, a make) and "A Place Far Away" (a take of bob's card,
  and a card alice already holds: "you already hold …; nothing to take").
  Measured geometry (CSS px, 375 wide):
  - before, Deep Inland: take title x=55; its make neighbour's title x=82.
  - after, Deep Inland: take title x=87; the make neighbour at 82. The 5px is
    the track code's width (ANY vs EST); see "Noticed, not fixed".
  - before, A Place Far Away: take title x=55; make neighbour x=87.
  - after, A Place Far Away: take title x=87; make neighbour x=87.
  - the take's tick centre is within 1px of its title's centre.
  - the take row has no `button`, no `aria-expanded`.
  Screenshots stayed in the session's scratch folder; they are attached to
  the PR.
- The watcher's copy: none to check. The step ledger is drawn only inside
  `ClaimChoiceModal`, which `PrologueView` mounts for the claimant alone.
  A watcher sees the tile's detail rows ("Claimed by …", "Takes X from Y"),
  which have no step markers, so nothing there changes.

## Behaviour changes to look at before merging

- A take row now shows a gold tick square, the same as a done step. Screen
  readers announce a take row's tick as "check mark", as they already do for
  done steps.
- Nothing else changes: the take row's summary, the "Still need: …" string,
  the Claim button's count (`Claim (n of m done)`) and the server are the same.
  A take was already counted as done (`claimSteps.ts`, `complete: c.isTake`).

## Open questions for the owner

- Should a take's tick (and a done step's) be read aloud as "check mark", or hidden from speech? Filed as `docs/work/questions/take-tick-read-aloud.md`.

## Noticed, not fixed

- `trackCode.css` gives `.track-code` no fixed width, so the title after it
  moves with the code's letters: ANY and EST differ by about 5px at 375px,
  and an asset step with no track code starts its title at x=48 against the
  card rows' x≈82. A fixed-width code column would align them all. The fix
  lives in `shared/trackCode.css`, outside this item's files.
