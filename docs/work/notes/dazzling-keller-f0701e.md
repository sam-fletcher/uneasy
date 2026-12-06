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
- The nightly self-test on this PR (run 47595725968, `ubuntu-latest`) failed one
  spec: `chronicle_histories.spec.ts:397`, "mar: a depleted artifact is gone from
  the next chooser's picker". It passed locally once the browser was installed, and
  the install step was not the failure. The spec clicked Submit and read
  `invoked_artifact_ids` before the server had answered. See the next section.

## The Chronicle Histories flake (found by the self-test)

- **Symptom:** `expect(d.invoked_artifact_ids).toContain(aliceArt.id)` got
  `[carol's, bob's]`: alice's artifact, which carol had just invoked, was not in the
  list yet.
- **Cause:** a race in the spec. After Submit, the test waited only for
  `expectHeading(carol, /^(Waiting on |Your move)/)`, and carol's screen already
  said "Your move" before she submitted. So the check passed before the server
  answered.
- **Evidence:** on 1.65.2 the unchanged spec failed 9 of 40 runs locally, and the
  failure had the same shape every time. On 1.60.0 (main's lockfile, a scratch copy)
  it passed 20 of 20. None of the seven failed nightlies on main I read (2026-11-15
  to 2026-12-03) failed this spec, so it was not a known failure there.
- **Fix:** the spec waits for the `mar-choice` POST to return 200 before it reads
  anything. On 1.65.2 it then passed 40 of 40, and the whole Chronicle Histories
  file passed 19 of 19.
- **Not established:** exactly which 1.65 change moved the timing. The race was in
  the spec all along; 1.65 made it visible. I did not confirm this against the
  Playwright changelog.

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
