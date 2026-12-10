# Prologue cleanup: e2e setup onto the claim helper and seeds, seed test mounts the routes

Branch `claude/prologue-clean-e2e-seeds-2f7463`, stacked on `claude/prologue-rounds` (PR #414). Settled
tidying, no tracker item came with it, so none is deleted. No game behaviour and no `frontend/src/`,
`model/`, `game/` or other `handler/` change.

## What changed and why

- **The inline claim drivers now use the helper.** `prologue_slots.spec.ts` (three `claimOver`s) and
  `prologue_claim.spec.ts` (its one POST) call `claimTile` instead of posting `/prologue/choose` by hand.
  None of the four built a bad or racing request, so none is left inline. `prologue_copy.spec.ts:275`
  (the `page.route` interception) is untouched, as asked.
- **`claimTile` returns the claim's reply.** `prologue_claim.spec.ts` still asserts the reply's cards.
  Card names are now `Card ${n}.${j}` (were `Card asset …`), so a spec that reads a card back passes the
  tile's id. `prologue_slots` does, and asserts on those names (the take prompt and a card-name match).
- **The slots spec's retinue lookup** matched `Holdfast of <id>`; it now matches the helper's
  `<name> Holdfast <id>`. Same element, same assertion.
- **New `openSeededChoosing`** in the helper: the seeded counterpart of `openPrologue` (seed, track,
  seat). Used by `prologue_copy` and `prologue_screens`.
- **Seeds where the state matches** (round-2 setups that asserted only round-2 headings, tile states and
  the marginalia nudge): `prologue_copy` choosing (4 claims → `round 2, claims 1`, two tests) and
  `prologue_screens` choosing (4 → `round 2, claims 1`), tile grids (4 → `round 2, claims 0`, two tests).
- **Kept on `claimTurns`, each with a comment saying why:**
  - `prologue_copy` declare (9 claims): the test needs carol to hold no ANY. The seed leaves her a heart
    (HQ), probed on the same seats, so she would hold one.
  - `prologue_copy` "a watcher follows the round" (3 claims): its named claims (The Paramour by alice,
    then Near the Enemy and A Place Far Away) include The Paramour, which the seed's round 1 gives carol.
  - `prologue_screens` ranking (9 claims): the hand ("3 ANY left") and the tied pair at zero are the
    picks' own. The seed leaves bob two ANY and carol a heart.
  - `prologue_screens` profile row (3 claims): the round-1 → round-2 transition is what it asserts, so
    it cannot start from a seeded round 2.
- **`dev_prologue_integration_test.go` mounts the route table** (`mountedDevRouter`, with the dev
  shortcuts and a `hub.NewManager()`) instead of a hand-built chi router. The seed test's own
  comment about route context is kept, reworded.

## How it was verified

All against this worktree's own code, on the private database `uneasy_claude_prologue_clean_e2e_seeds_2f7463`
and a private server on :8192 (stopped at the end).

- `make check-fast`: passes (run twice; the second after a prettier fix to `prologue_screens.spec.ts`).
- `make test-integration-run RUN='TestDevSeed_' PKG=./handler/` against the private database: passes
  (`_PrologueChoosing`, `_PrologueRanking` 2–5 players, `_PrologueRefusals`, `_SameNamesInParallel`).
  Not bitten: this changes test setup only, so there is no new behaviour for a bite to prove.
- e2e, the six specs in the brief (`prologue_claim`, `prologue_slots`, `prologue_copy`,
  `prologue_screens`, `prologue_seeds`, `watcher_ping_row`): 24 of 24 pass after the change.
  Before the change, the same 24 passed in 35.6s; after, 37.2s and 41.1s on two later runs.
  **No measurable speed-up.** The seeded setups save a few hundred ms each, lost in run-to-run noise.
  The 9-claim setups that remain are the ones with the most claims, and they stay for the reasons above.
- No UI change, so no screenshots.

Not run: the full `make test-integration` (the brief names the dev-seed tests). The rest of the e2e
suite was not run either; these helpers are used only by the six specs above.

## Behaviour changes to look at before merging

None in the game. Test-side: card names in helper-made claims now read `Card <id>.<j>`, and the slots
spec's retinue lookup reads `<name> Holdfast <id>`.

## Open questions for the owner

None.

## Noticed, not fixed

- `claimTurns` on a seeded table would start its pick list again, and fail on a tile the seed already
  claimed. Nothing does this now; the seed helper's doc comment says so.
- `prologue_seeds.spec.ts` carries on with `claimTurns` after a seed, with its own pick list (the seed's
  pick list leaves those tiles alone). That is the intended use and is not changed here.
