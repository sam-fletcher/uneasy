# dazzling-keller-f0701e

## What changed and why

- **`@playwright/test` 1.60.0 → 1.65.2**, pinned exactly in `frontend/package.json`.
  Playwright 1.61 added Ubuntu 26.04 support, which is what the nightly pin was
  waiting for.
- **`@types/node` 25.5.2 → 24.19.4**, pinned exactly. The runtime is Node 24
  everywhere, so the types now match it.
- **`.github/workflows/e2e-nightly.yml`**: the `e2e` job is back on
  `ubuntu-latest`, and the comment above it now says why the pin is gone. Nothing
  else in the file changed (the parallel Actions session edits the `uses:` lines).
- **Tracker**: `docs/work/next/deps-playwright-types-node.md` deleted.

The passkey idea (1.61's `browserContext.credentials`) is left out, as the brief asked.

## How it was verified

- `make check-fast`: passed on this branch (Go unit, lint, svelte-check 0 errors,
  Vitest 3787 tests, tooling checks).
- Full Playwright suite against this worktree's own server (`make build`, then
  `./server` on port 8192 with `UNEASY_DEV=1`, private database
  `uneasy_claude_dazzling_keller_f0701e`, `E2E_BASE_URL=http://localhost:8192`):
  **352 passed, 0 failed** (8.2 min), Chromium 159 (`chromium_headless_shell-1255`).
- The first run of the suite failed on all 352 specs before any test ran:
  `browserType.launch: Executable doesn't exist`. The Chromium build for 1.65.2 was
  not installed on this machine. `npx playwright install chromium` fixed it. That was
  an environment gap, not a spec failure, and no spec was changed.
- No spec needed a fix. The 1.65 behaviour changes the item lists (accessible names
  for `checkbox.spec.ts`, inert elements in `prep_copy`, `checkbox` and
  `host_festivity`, RFC 6265 cookies in `smoke.spec.ts`) did not show up in this
  run.
- Not run: `make test-integration` (no Go or SQL file changed). The nightly
  workflow's self-test on this PR is the CI proof for the Ubuntu change; its result
  is in the PR, not here.

## Behaviour changes to look at before merging

- The nightly e2e job runs on `ubuntu-latest` again, so it will run on Ubuntu 26.04.
  The item's done-check is the self-test's install step: it should no longer print
  "does not support chromium on ubuntu26.04-x64".
- Playwright 1.65.2 is a minor-version jump from 1.60.0 (it also changes the
  bundled Chromium, to 159).

## Open questions for the owner

- None.

## Noticed, not fixed

- After `npm install`, npm reports 3 advisories (1 high, 1 moderate, 1 low) in the
  dependency tree. I did not look into which packages they are in.
- `docs/work/next/deps-actions-and-small-linters.md` and
  `docs/work/next/deps-sveltekit-3.md` point at this item (`after:` / a note about
  running beside it). The pointers resolve as done now that the file is deleted, so
  nothing needs editing.
