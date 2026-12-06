# Prologue claim spec: the asset-news read is not a refetch

## What changed and why

`prologue_claim.spec.ts` failed on `main` (nightly and PR #309's e2e run). Its
zero-fetch guard counted every GET under `/api/tables/<id>/`, and the asset
blue-dot change (#304, `29c6646e`) added `GET /seen/assets`: the page reads the
news about 300ms after any asset event, so alice's claim tripped the guard.

The fix excludes that one read from `countTableGets`, with a comment saying
why. The guard still covers everything the spec is about: the board, sheets,
cards, assets and plans must arrive on the socket payload, not by a refetch.

**Why (a) and not (b).** The event payload can't say who a learned secret is
news to without leaking it, so the page asks the server. That reasoning is the
#304 build's, not an owner ruling: see the comment at the top of
`frontend/src/lib/assetNewsState.svelte.ts` and the Client section of
`docs/work/notes/asset-new-dot-c674f3.md`. So the read is a deliberate,
debounced side-channel. Making the news come from the event payload would
change the secret-visibility contract on the server, not just the client.
Nothing about product behaviour changes, so no coordinator question was
needed.

The spec counts the news read apart from refetches, and asserts that each page
makes at most one for one claim. So a broken debounce fails it.

Other e2e specs: `countTableGets` is used only in this spec. The other
`toEqual([])` hits assert secret visibility and game state, not request lists,
so none has the same pattern.

## How it was verified

Against this worktree's own server (`:8152`, private database
`uneasy_claude_serene_swirles_2080bf`, dropped after the run):

- `prologue_claim.spec.ts`: passes three times in a row (`--repeat-each=3`), with the news-read count asserted.
- With the exclusion disabled, the spec fails with "alice refetched after her
  own claim", listing `/api/tables/<id>/seen/assets`. So the guard bites on the
  read that was failing on `main`, and the exclusion is what makes it pass.
- Full Playwright e2e suite: 341 passed, 0 failed.
- `make check-fast`: exit 0 (3751 Vitest tests, lint, hooks, tracker).

Not run: `make test-integration` (no Go code changed). The nightly on `main`
will confirm the fix only after this merges.

## Behaviour changes to look at before merging

None. The test file is the only change.

## Open questions for the owner

None.

## Noticed, not fixed

- The client asks for the news after every asset event, including in the
  Prologue, where the server always answers with nothing. Harmless. A
  follow-up: `docs/work/next/news-read-before-main-event.md`.
- The brief had no tracker item in `docs/work/next/`, so nothing was deleted
  there.
