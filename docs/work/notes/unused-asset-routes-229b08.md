# Hand-over: remove the asset routes nothing calls

## What changed and why

The server had three asset routes the app never called, each letting a player
act on an asset at any moment, outside the game's turn order:

- `POST /api/tables/{id}/assets` (create an asset of any type, free)
- `POST /api/assets/{assetId}/leverage`
- `POST /api/assets/{assetId}/refresh`

The round-13 design board ruled that they go. They are now removed from
`cmd/server/main.go`, and their handlers are deleted from `handler/assets.go`.
`refresh` had no test user, so it is gone outright.

The first two were test fixtures: the e2e helpers and the integration harnesses
built boards with them. They move to dev-only routes, mounted only under
`UNEASY_DEV=1` beside the other `/api/dev/*` shortcuts:

- `POST /api/dev/tables/{id}/assets` (`DevCreateAsset`)
- `POST /api/dev/assets/{assetId}/leverage` (`DevLeverageAsset`)

The handler bodies moved unchanged, including the caller's membership and owner
checks, so a fixture behaves as before. The tests changed only their path
prefix (and the integration harnesses' router registrations). I kept the old URL
shape rather than the body-id style the other dev routes use, so the diff reads
as a move.

Also removed:

- The frontend wrappers `createAsset`, `leverageAsset`, `refreshAsset` in
  `frontend/src/lib/api/assets.ts`. `git grep` showed no caller.
- The helper `EmitAssetRefreshed` in `handler/system_posts.go`. Only the deleted
  refresh handler called it. Its batch sibling's comment no longer points at the
  removed endpoint.
- Two comments that cited the removed routes (`handler/rolls_leverage.go`, and
  the section header in `handler/assets.go`).

Kept, because other code uses them: `requireOneMarginalia`,
`createAssetWithFirstMarginalia`, `EmitAssetCreated`, `EmitAssetLeveraged`,
`requireAssetOwner`, and the `EventAssetRefreshed` constant.

## How it was verified

Against this worktree's own code, on a private database
(`uneasy_claude_unused_asset_routes_229b08`, dropped afterwards):

- `make check-fast` passed. Go lint and vet, `svelte-check` (852 files, 0 errors),
  Vitest (138 files, 2800 tests), and the tracker check.
- `make test-integration`: every package passed except `handler`, which first
  failed in two harnesses still posting to the removed create route. I repointed
  those harnesses at the dev route, then reran `./handler/` alone, and it passed.
  I have not rerun the other packages since that change. They do not import the
  handler harness, and they passed in the same run.
- New test `cmd/server/asset_routes_integration_test.go`
  (`TestRemovedAssetRoutesAreNotMountedInProduction`). It builds the production
  router with a real store and dev routes off, then requires each removed path,
  and the two dev paths, to refuse a POST with chi's own 404 or 405 body. I
  checked that it bites: restoring one removed route in `cmd/server/main.go`
  made it fail with `404 "asset not found"`. The bodies matter, since a mounted
  handler on a missing id also returns 404.
- E2E: 84 tests in the 10 specs that use the moved fixtures (`chat`,
  `clandestinely_liaise`, `clandestinely_liaise_secret_text`,
  `exchange_courtiers`, `host_festivity`, `propose_duel`, `plan_rows`,
  `retinue_pieces`, `scenes`, `spread_propaganda`), all passing against this
  worktree's server on `:8100` with `UNEASY_DEV=1`.

**Not run:** the full `make test-e2e` suite, and the other specs. None of their
calls use the removed routes, but I have not run them.

## Behaviour changes to look at before merging

- In production, the three routes now return 404 or 405.
- The create and leverage fixtures exist only with `UNEASY_DEV=1`. Anything
  that seeded a board through the old routes outside the dev container needs
  the dev route instead.
- `docs/DEVELOPMENT.md` has two new rows in the dev-route table.

## Open questions for the owner

None.

## Noticed, not fixed

- `frontend/src/lib/api/client.test.ts` uses `/assets/1/leverage` as a sample
  path for `apiFetch`'s error handling. It calls no wrapper, so I left it.
- Some integration tests are named for the removed routes but test the SQL
  queries directly: `TestLeverageAsset_MarkAsLeveraged`,
  `TestLeverageAsset_Idempotent` and `TestRefreshAsset_UnmarkLeveraged`
  (`handler/assets_integration_test.go`). I left the names, since they test the
  queries.
- `ClearMainCharacter` is now called only by the dev create fixture and tests.
  Its query stays, because it is still used.
- `gofmt -l` flags three files I did not touch:
  `handler/plan_make_war_integration_test.go`,
  `handler/push_notifications_integration_test.go` and
  `handler/wait_state_integration_test.go`.
