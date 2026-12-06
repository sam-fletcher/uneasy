# Skip the asset-news read before the Main Event

Tracker item: `news-read-before-main-event` (deleted with this PR).

## What changed and why

The page asked `GET /seen/assets` after every asset event, the Prologue's
included. The server records news only in the Main Event and the Shake-Up
(`db/queries/asset_news.sql`), so a Prologue read always came back empty.

- `assetNewsState.svelte.ts`: `AssetNewsState` takes a phase getter. `refresh()`
  returns without a request unless `recordsAssetNews(phase)`: the phase is known
  and is neither `lobby` nor `prologue`. Every caller goes through `refresh()`
  (reconnect, window return, the debounced asset events), so all of them skip.
- `routes/table/[id]/+page.svelte`: the news read left the `Promise.all` in
  `loadGameState` and is started right after `game = data.game`, so the gate
  sees the phase the server just returned. A live `phase.changed` already calls
  `loadGameState` (`ws-handlers.ts`), so the Prologue→Main Event transition
  reads on the live change, and a page load in the Main Event reads too.
- Server untouched. Shake-Up and `ended` read as before.

The brief for this work said the comment at `assetNewsState.svelte.ts:44-46`
(and `:75`) already recorded that nothing is kept before the Main Event. It did
not. The item only points to that file for why the read exists. The rule is
in the queries under `db/queries/` (`RecordAssetNews`, `AddSecretVisibility`,
`GrantSecretVisibilityForAsset`), and `recordsAssetNews`'s comment now names
them.

## How it was verified

Against this branch's own server (private database
`uneasy_claude_busy_franklin_7f3b31`, port 8192), not the containers:

- `make check-fast`: passed (187 files, 3785 tests, lint, svelte-check).
- `frontend/tests/e2e/prologue_claim.spec.ts`: now asserts zero news reads
  (was "at most one"). Failed before the fix (alice made 1 read); passes after.
- `frontend/tests/e2e/news_read_main_event.spec.ts` (new): seeds a four-player
  `prologue_closing`, asserts no news read, readies everyone through the real
  `closing-ready` endpoint, and asserts a news read after the live transition
  into row 1. Mutation check: removing the post-load `assetNews.refresh()` made
  it fail with "no news read on the Main Event transition"; restored, it passes.
- `frontend/src/lib/assetNewsState.test.ts` (new, 5 cases): no read in the
  lobby, Prologue or before the game loads; reads from the Main Event on, and
  after the phase moves into it. Mutation check: disabling the gate fails 4.
- Passed on the worktree server: `prologue_claim`, `news_read_main_event`,
  `asset_new_dot` (the Main Event dot, which needs reads), `main_event_seed`,
  `prologue_screens` (all three tests), and the resync paths in
  `connection_notice` and `page_cache`. All green.
- The only spec that mentions `seen/assets` is `prologue_claim.spec.ts`.

Not run: `make test-integration` (no Go code changed); the full e2e suite.
No screenshots: nothing visible changes.

## Behaviour changes to look at before merging

- On a page load or reconnect in the Main Event, the dots now arrive one
  request after the game state, not alongside it. The read no longer runs in
  parallel with the other loads. Nothing else waits on it.
- In the Prologue, no `/seen/assets` request is made at all.

## Open questions for the owner

None.

## Noticed, not fixed

- `prologue_screens.spec.ts`'s closing seed is three players, and at three
  `closing-ready` also wants an extra peer made first. The new spec uses four
  to avoid that. Worth knowing for other closing tests.
