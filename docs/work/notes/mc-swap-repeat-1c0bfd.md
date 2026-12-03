# mc-swap-repeat — hand-over note

Branch `claude/mc-swap-repeat-1c0bfd`. Built from `docs/work/next/main-character-swap-repeat-request.md`
(deleted), with the fix as settled in that item.

## What changed and why

**A repeat of the current main character is a no-op** (`handler/assets.go`, `UpdateAsset`).
`PUT /api/assets/{id}` with `is_main_character: true` on an asset that already is the
player's main character (and isn't destroyed) used to run the whole swap path again: the
`asset.main_character` log line, the repoint of a stale scene peer, the asset and row-state
broadcasts. A retry or a second tab posted the line twice. Now that case writes nothing,
logs nothing and broadcasts nothing, and returns 200. The check sits after
`requireAssetOwner`, so a request for someone else's asset is still refused. A name sent in
the same request is still applied and broadcast. A demote of the current main character is
unaffected: it still gets the existing 400.

A repeat is silent only when it arrives after the first request has finished. Two requests
for the same target that truly overlap both read the old main character before either clears
its flag, so both get past the swap gate and both log the "main character" line. The tear is
the only part this fix silences.

**The main-character half of `UpdateAsset` moved to `applyMainCharacterRequest`**
(`handler/assets_main_character.go`). Written inline, the no-op guard took `UpdateAsset` to
cognitive complexity 44, over the lint limit of 40. The apply, repoint and log steps now live
in one helper and the handler only decides whether to call it. After the extraction
`UpdateAsset` measures 35.

**A tear that touched no row** (`tearOldMainCharacterMarginalia`). It uses the count
`TearMarginalia` returns (`:execrows`). If the count is 0, a concurrent request already tore
that note after this one read the old main character's marginalia. That tear is not announced
here: no `EventMarginaliaTorn` broadcast and no `EmitMarginaliaTorn` post. The helper then
calls `DestroyIfAllMarginaliaTorn` (`destroyIfEveryNoteTorn`). The old main character may still
need destroying: the note may have been torn by a path that doesn't destroy, such as the dev
tear. A destruction is announced only when that call makes it, and the query is a no-op on an
asset already destroyed, so the winner's destruction is not repeated. The caller still clears
the old main character's flag. No locks; the transaction shape is unchanged.

Nothing here runs inside `deps.InTx` or `inTx`, so the broadcast-after-commit guard
(`handler/broadcast_after_commit_test.go`) has nothing new to police. It stays green.

## How it was verified

Against this worktree's own code, on a private database `uneasy_claude_mc_swap_repeat_1c0bfd`
(never `uneasy_test`). The e2e server ran on a second private database,
`uneasy_claude_mc_swap_repeat_1c0bfd_e2e`, so the integration suite's TRUNCATE could not touch it.

- `make check-fast` exits 0 (lint, vet, unit suites, svelte-check, Vitest, guard scripts).
- The full `make test-integration` run on the private database exits 0 both before and after the
  destroy follow-up: every package `ok`, with `uneasy/handler` at about 532 s before and 365 s after.
- New integration tests, in `handler/assets_main_character_integration_test.go`, all pass:
  - `TestMainCharacterSwap_RepeatOfCurrentMainCharacterLogsOnce`: the repeat returns 200, leaves one
    `asset.main_character` post and one `marginalia.torn` post in total.
  - `TestMainCharacterSwap_RepeatOfCurrentMainCharacterSendsNothing`: a WebSocket client connected
    after the swap gets no frame for the repeat (checked with the marker method).
  - `TestMainCharacterSwap_RepeatOfCurrentMainCharacterByNonOwnerRefused`: 403 "you do not own this
    asset" as before, no log post. This is a guard: it passes with and without the fix, because the
    ownership check already came first.
  - `TestTearOldMainCharacterMarginalia_LostRaceAnnouncesNothing`, two subtests: a note with others
    left, and the last intact note. It tears the note and, for the last one, destroys the asset
    directly through the queries, then calls the helper with the stale snapshot. No tear, destroy or
    WebSocket event is announced.
  - `TestTearOldMainCharacterMarginalia_TornElsewhereStillDestroysOnce`: the last note is torn
    directly with no destroy, then the helper runs. The asset ends destroyed, with one
    `asset.destroyed` post and one destruction frame, and no tear is announced.
- **Bite checks:**
  - With the fix reverted to `main`, `LogsOnce` failed (expected 1, got 2), `SendsNothing` failed
    (it received `scene_post.created`, `asset.updated`, `row_state.changed`), and both `LostRace`
    subtests failed (`marginalia.torn` appeared, and for the last note `asset.destroyed` too).
    The guard test passed both ways, as intended.
  - With the destroy follow-up reverted to the earlier commit, which skipped the destroy when no
    row was torn, `TornElsewhereStillDestroysOnce` failed (`Should be true` on the destroyed
    check). Restored after.
- e2e on the worktree's own server (`make build`, `./server` on :8192, `E2E_BASE_URL` set):
  `retinue_pieces.spec.ts` and `main_character_give_away.spec.ts`, 14 of 14 passed.

**Not run:** the rest of the e2e suite, and any browser check at 375px. No screen changed, so no
screenshots.

## Behaviour changes to look at before merging

- A repeat of the current main character's `PUT` is now 200 with no effects, when it arrives after
  the first request has finished. Before, it logged a second "main character" line and broadcast the
  asset and row state again.
- Two requests for the same target that truly overlap still each log the "main character" line. Only
  the tear goes quiet.
- A request whose tear finds the note already torn (a true race) now posts no tear. If every note is
  then torn, the old main character is destroyed and announced once, by whichever request makes that
  change. Before, the loser logged a tear that did not happen and, on the last note, a second
  destruction.

## Open questions for the owner

None.

## Noticed, not fixed

- `gofmt -l` flags `handler/plan_make_war_integration_test.go`,
  `handler/push_notifications_integration_test.go` and `handler/wait_state_integration_test.go`.
  Those files are untouched by this branch, so the problem predates it.
