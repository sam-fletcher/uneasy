# deps-node-26-ca54d2 — hand-over note

Branch `claude/deps-node-26-ca54d2`. Built from `docs/work/next/deps-node-26.md` (deleted). The last
runtime upgrade of the December 2026 dependency sweep: Node 24 → 26 (the LTS line since 2026-10-28).

## What changed and why

Every Node pin moved in one change, so CI tests the Node that ships:

- `frontend/.nvmrc` 24 → 26, and `engines.node` `>=24` → `>=26`.
- `@types/node` 24.19.4 → 26.6.11 (latest 26.x at the time, exact). It pulls `undici-types` 7.24.6 → 8.9.0
  through the lockfile; nothing else in the lockfile moved.
- `Dockerfile` frontend stage and the dev `frontend` service in `docker-compose.yml`: `node:26-alpine`.
- `node-version: 26` in both `ci.yml` jobs and `e2e-nightly.yml`.
- `docs/DEVELOPMENT.md`: the prerequisites line and the "Node 26 everywhere" paragraph.

A grep for `24` near "node" found no other pin (no Makefile guard, no script). No tool needed a version bump:
Vite 8, SvelteKit, Vitest 5.1.2, Playwright 1.65, ESLint, Prettier, knip and svelte-check all ran unchanged.
`.github/dependabot.yml` is another session's; this PR does not touch it.

## How it was verified

All against this branch's code, on Node v26.14.0 (the official tarball, checksum-verified, on `PATH` only
for these runs — nothing installed system-wide):

- `make check-fast`: green (Go lint/vet/tests, svelte-check 0 errors, ESLint + knip, Prettier, 188 Vitest
  files / 3815 tests, hooks, tracker, actionlint, zizmor).
- `make build`: green.
- `docker build .` (the production image): the frontend stage ran on `node:26-alpine` (v26.14.0), `npm ci` and
  the Vite build succeeded, final image built.
- Full Playwright e2e suite (356 tests, 5.8 min, Node 26) on this worktree's own server (`:8187`, private database): 356 passed.
- Not run here: `make test-integration` (no Go changes) — CI's integration job covers it. CI runs no e2e, so
  the run above is the only e2e check before merge.

## Behaviour changes to look at before merging

**None at runtime.** The Dockerfile's frontend stage builds the static SPA; the runtime image is alpine with
Go only. So Node 26 changes the *build*, not the running server.

The one visible difference: on Node 26, Vitest workers print `ExperimentalWarning: localStorage is not
available because --localstorage-file was not provided` (Node 25+ enables Web Storage by default). Harmless;
all tests pass. See below.

## After merging (owner)

- The dev `frontend` container needs `docker compose up -d` so it pulls `node:26-alpine`.
- Your own shell needs Node 26 (`nvm install 26` / `fnm install 26`) to run `make check-fast` outside Docker.
  `engines` only warns on an older Node; it does not refuse.

## Open questions for the owner

None.

## Noticed, not fixed

- The `localStorage` ExperimentalWarning in Vitest output on Node 26 (above). Passing `--localstorage-file` or
  stubbing `localStorage` in the test setup would silence it; not worth a change unless it irritates.
- npm 11.21 warns `fsevents@2.3.3 has install scripts not yet covered by allowScripts` on `npm install`. It
  is a macOS-only optional dependency; not touched.
