# Drop the Shake-Up snapshot's legacy empty arrays

Branch `claude/wonderful-cray-496fca`. Closes `next/shake-up-drop-legacy-snapshot-arrays.md`.

## What changed and why

- `handler/shake_up.go`: `openShakeUpSnapshot` no longer sends `"adjustments": []` and
  `"passes": []`, nor the comment that explained them. Sealed rounds (#281, merged 2026-12-04)
  had kept them so a tab still on pre-sealed-rounds code wouldn't throw on a missing field. That
  release has been live for several deploys, so the one-release wait the comment set has passed.
- `handler/shake_up_rounds_integration_test.go`: removed
  `TestShakeUpRounds_SnapshotKeepsTheLegacyArraysForOldTabs`, which only pinned the two arrays.
- `cmd/server/shake_up_routes_integration_test.go` (new): walks the production router and requires
  `POST /api/tables/1/shake-up/adjust` and `.../pass` to be unrouted, using the same chi-body check
  as `TestRemovedAssetRoutesAreNotMountedInProduction`. The paths come from `be008129`, which
  replaced `ShakeUpAdjust` and `ShakeUpPass` with `pick` and `withdraw`.

Nothing in the frontend read either field. The `ShakeUpSnapshot` type in
`frontend/src/lib/api/shakeup.ts` never declared them, and no fixture did, so no frontend change.

## How it was verified

Against this branch's code:

- `make check-fast`: passed (exit 0). It covers lint, Go unit, svelte-check and Vitest (3931 tests).
- `make test-integration` on a private database, `uneasy_claude_wonderful_cray_496fca` (created
  and kept; to be dropped after the PR merges). Passed, including the new route test.
- The new route test bites: I temporarily mounted `POST /tables/{id}/shake-up/pass` in
  `cmd/server/main.go` returning 200. The test failed with `got 200 ""`. I then reverted
  `main.go` (`git checkout`), so it is not in the diff.
- e2e against a worktree server on `:8192` (private database): `shake_up.spec.ts` 5/5 passed;
  `shake_up_copy.spec.ts` 4/4 passed. The copy spec includes a status-only check that the old
  adjust route returns 404. It is still correct, and I left it alone.

Not run: the full e2e suite (only the two Shake-Up specs above). No UI changed, so no screenshots.

## Behaviour changes to look at before merging

- A tab still running the pre-2026-12-04 screen (the code that reads `openSpend.adjustments.length`)
  will now throw a TypeError on its next Shake-Up refresh, instead of showing a stale screen. The
  owner has accepted this. It is a one-way change: a tab open on pre-2026-12-04 code can't recover
  without reloading.
- Anything calling `GET /shake-up` and reading `open_spend.adjustments` or `.passes` breaks. No
  code in the repo does.

## Open questions for the owner

None.

## Noticed, not fixed

- `frontend/tests/e2e/shake_up_copy.spec.ts` asserts the old `shake-up/adjust` route returns 404
  as a bare status check. The new router test covers the same paths more strictly, but the e2e
  check is harmless, so I left it.
