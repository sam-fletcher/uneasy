# Delete the duel's clean-up after a destroyed stake

## What changed and why
With a war joined only in the cost of battle (#178) and a main character changed only
in a scene or the plan step (#177), no asset can be destroyed while a duel's take
waits. So the code that re-settled a waiting duel after a stake was destroyed can
never run in play. This removes it.

- **Deleted `settleDuelClaimsAfterDestroy`** (`handler/plan_propose_duel.go`), its
  query `ListResolvingDuelPlansStakingAsset` (`db/queries/duels.sql`, regenerated with
  `make sqlc`, so `db/gen/duels.sql.go` drops it too), and its two calls: in
  `emitAssetDestruction` (`handler/asset_effects.go`) and in the old-main-character
  destroy (`handler/assets_main_character.go`).
- **Kept** the destroyed-stake filter in `pduelClaimable`, now commented as a one-line
  net rather than a live path. Kept `repointScenePeerToNewMainCharacter`, which a
  scene swap still needs. `applyAutoChoiceOnRoll` stays: `rolls_dice.go` still calls it.
- **Tests.** Deleted the three tests that only exercised the removed path:
  `TestProposeDuelHTTP_Mar_AllStakesDestroyedSettlesItself`,
  `TestProposeDuelHTTP_Make_AllStakesDestroyedSettlesItself` and
  `TestProposeDuelHTTP_Make_OneStakeDestroyedLeavesNoChoice`, with their two helpers
  `duelDestroyStake` and `seedMakeWithPileOfThree` (no other caller). Kept
  `TestProposeDuelHTTP_Mar_DestroyedStakeIsNotClaimable`, which pins the kept filter:
  it destroys the stake with `h.q.DestroyAsset` directly, so it doesn't rely on the
  removed hook. Only its doc comment changed (it said play could destroy a stake
  mid-claim, which the gates now rule out).
- **Frontend.** `RollPhase.svelte`'s `liveSelection` comment named the deleted
  function; reworded. The filter itself is unchanged, and the Vitest case for it still
  runs.
- **Tracker.** Deleted `docs/work/next/duel-destroy-cleanup.md`.

## How it was verified
- `make check-fast` passes on this branch: Go unit tests, svelte-check (0 errors),
  Vitest (2812 passed), and the hook and tracker checks.
- `make test-integration` passes on a private database
  (`uneasy_claude_duel_destroy_cleanup_8fabeb`, dropped afterwards). It ran against
  this worktree's code, not `main`.
- Not run: e2e and the browser. The only frontend change is a comment, so nothing
  observable moved, and no spec was needed.
- "Each new test bites" doesn't apply: no test was added. Deleting the three tests
  removed no coverage of kept behaviour.

## Behaviour changes to look at before merging
- None intended in play. The removed path was reachable only if a staked asset was
  destroyed while its duel's take waited. The two gates (#177, #178) close the in-turn
  route to that.
- If a destruction did land during a waiting take, the claim would no longer re-settle
  itself: the duel would sit in `roll` with no button for the claimant. See the open
  question below.

## Open questions for the owner
- Two direct-API routes are not gated by row state, so they can still reach a break
  while a take waits: `POST /plans/{id}/resolve` (starts a second plan on the row) and
  `POST /tables/{id}/pass-focus` (advances the row while a duel is still resolving,
  then battle costs fall due). The UI never calls either. Both predate this change and
  are tracked as `docs/work/next/gate-resolve-and-pass-focus.md`. Until that lands, the
  net in `pduelClaimable` covers only the claim, not the roll's stuck state.

## Noticed, not fixed
- Older notes in `docs/work/notes/` (`main-character-swap-window-8e7be6.md`,
  `duel-take-list-39360a.md`, `plan-choice-rulings-6f2067.md`,
  `board-out-of-turn-b5e066.md`) still name `settleDuelClaimsAfterDestroy`. They are
  history, so I left them alone.
