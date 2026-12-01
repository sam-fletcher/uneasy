# At-risk line: the owner's retinue only

## What changed and why

Ruled 2026-11-30 (board `R14-22-other-none`): a warning appears only where the
viewer can act on it. The retinue's "N assets have too few marginalia. <owner>
can still shore them up." line is gone for everyone but the owner.

- `RetinueView.svelte`: the notice is now `{#if atRiskCount > 0 && isSelf}`, and the
  other-player branch and its wording are deleted. The owner's notice ("N assets
  need marginalia. Fill an empty slot…") is unchanged. The header comment says
  the same.
- Kept as they were: the red "+" on the slot to fill (`atRiskSlot`, already gated
  on `canEdit`), the tiles' notes and empty slots (for everyone), `breakWarning`,
  and the red at-risk cards in pickers.
- Tests that pinned the removed wording were rewritten to pin its absence:
  `retinuePieces.test.ts` (the other-player and spectator cases now assert no
  notice; the danger-notice case is now looked at by its owner),
  `plans/namesInStringsPlaces.test.ts` (the owner name in a notice is gone, so the
  test now asserts there is no notice for another viewer), and
  `e2e/retinue_pieces.spec.ts` (the other-player spec now asserts no warning and
  that the empty slots still show).

"Owner" is the same test `canEdit` already uses: `isSelf`, i.e.
`viewerPlayerId === playerId`. A spectator (`viewerPlayerId` null) is not an owner.

## How it was verified

Against this branch's code:

- `make check-fast`: passes (svelte-check 0 errors; unit 139 files, 2890 tests).
- `make test-integration` on a private database (`uneasy_claude_at_risk_line_own_only_2e7784`,
  dropped afterwards): passes. Frontend-only change, so it is a regression check, not
  a test of the change.
- Render tests (`retinuePieces.test.ts`): the other-player assertions were run red
  first, against the unchanged component (`expected … to contain 'too few marginalia'`).
  The owner-sees assertion ("says how many assets need marginalia, to their owner")
  was green before and after. It guards the kept behaviour; removing the notice would
  not turn it red, so it cannot bite on this change.
- e2e against the worktree's own server on `:8192` (`E2E_BASE_URL`): `retinue_pieces.spec.ts`
  and `table_shell.spec.ts`, 14 of 14 passed. The spec grep found no other spec that
  asserts "too few marginalia" or "can still shore" (`prologue_screens` checks the
  Prologue's "need marginalia" row, which is untouched).
- 375px viewpoints (seeded game 2: alice and bob; alice's retinue has five at-risk
  assets, each with one note, and 15 empty slots), by Playwright screenshots of the sheet
  at 375px wide:
  - alice opens her own retinue: the owner's notice, as before ("5 assets need
    marginalia. Fill an empty slot, or one break could destroy them."), and the
    add affordance on her empty slots, unchanged.
  - bob opens alice's retinue: before, a danger notice "5 assets have too few
    marginalia. alice can still shore them up."; after, no notice, no red marks.
    The tiles' notes and empty slots are in the same places.

Not run: the full e2e suite (the brief named two specs and the greps). The
"before" check was a server built from HEAD's `RetinueView.svelte`, not a run of
the old e2e spec; the old other-player e2e assertion was not re-run against it.

## Behaviour changes to look at before merging

- Other players no longer see any at-risk line on a retinue. The facts remain on the
  tiles (notes and empty slots), so nothing is hidden, only the warning is dropped.
- A retinue owned by a dummy/NPC: I found no player-owned dummy retinue in the code.
  Dummies in the repo are track rank-holders ("unclaimed" in `TrackBoard.svelte`), not
  players who own assets. Since nobody's `currentPlayerID` is a dummy, no viewer is its
  owner, so no notice shows and no "+" appears there. The old wording would have
  named a dummy who nobody could act for.
- Ended game: `RetinueView` does not check the phase. The player row suppresses at-risk
  marks once a game is `ended` (`atRiskForPhase`, `tableHeader.ts`), but the retinue
  still shows the owner's notice after the end. That is as built and left alone
  (the brief said to keep the owner's notice). See "Noticed, not fixed".

## Open questions for the owner

- None raised by this change.

## Noticed, not fixed

- `RetinueView` ignores the phase, so the owner's notice shows in the lobby and after
  the game ends. `atRiskForPhase` exists for the row, not the retinue. The lobby case
  comes from `tableHeader.ts`'s own comment (each joiner starts with a bare main
  character, which reads as at risk). I did not check the lobby or ended cases in a
  running game. Outside this item's scope, since the owner's notice was to stay as
  built.
