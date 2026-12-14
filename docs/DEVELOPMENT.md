# Development Guide

Go + Svelte web adaptation of the TTRPG. This document covers everything
you need to set up, run, and test the project locally. For the project
pitch and license, see the [top-level README](../README.md); for running
and administering a live instance, see [OPERATIONS.md](OPERATIONS.md).

## First-time setup

You need: **Go 1.27+**, **Node 26**, **Docker Desktop**, **golangci-lint**, and the repo linters (`make tools-install`).
`frontend/.nvmrc` pins the Node major (`nvm use`, `fnm use` and similar read it);
see [Frontend dependencies and Node](#frontend-dependencies-and-node).

```bash
# Install golangci-lint (dev linter), pinned to the version in the Makefile.
# Use this rather than `go install` or Homebrew: both compile the linter
# against whatever Go they happen to have, and a linter built against an
# older Go panics outright on a newer stdlib.
make lint-install

# Install the pinned workflow, shell and Python linters (actionlint, zizmor,
# shellcheck, ruff, squawk) that `make check-fast` runs. Same reasons, same directory.
make tools-install

# Install Air (Go hot-reload). Only needed to run the server outside
# Docker — `docker compose up` installs Air inside the container.
go install github.com/air-verse/air@v1.67.4

# Download Go dependencies
go mod download

# Frontend dependencies need no step of their own: the first `make` target
# that runs frontend tooling (make check-frontend, make check-fast, ...) runs
# `npm ci` for you, and runs it again whenever the lockfile changes.
#
# The embedded frontend build is the same: `make check-fast` runs `make
# frontend` for you when `cmd/server/frontend_dist/_app` is missing, as in a
# fresh worktree, and does nothing when it exists. It does not rebuild after a
# frontend edit, so run `make frontend` (or `make build`) yourself when you
# want the Go server to serve the change.
```

Both `go install` and `make lint-install` drop binaries in `$(go env GOPATH)/bin`,
which macOS does **not** put on `PATH` by default. The Makefile calls the linter
by absolute path so it doesn't care, but if you want to run these tools directly
from a shell, add that directory to your `PATH`:

```bash
echo 'export PATH="$PATH:$(go env GOPATH)/bin"' >> ~/.zshrc
```

## Running in development

```bash
docker compose up
```

This starts three services:
- **db** — Postgres on port 5432
- **server** — Go API on port 8080 (with Air hot-reload)
- **frontend** — Vite dev server on port 5173 (with HMR)

Open http://localhost:8080. The Go server proxies all non-API requests to Vite,
so you get a single origin with hot module replacement on the frontend.

**The `frontend` container keeps its own `.svelte-kit/`.** `./frontend` is
bind-mounted into the container, so without care the container and your host
would share `frontend/.svelte-kit/` (SvelteKit's generated files). They don't
share a SvelteKit *version*, though: the container installs the lockfile's, and
your host's `node_modules` can lag behind it until a `make` target refreshes it
(see [Frontend dependencies and Node](#frontend-dependencies-and-node)). Any host
command that loads SvelteKit's Vite plugin — `make test-frontend-unit` (so
`make check-fast` and `make check`), `vite dev`, `vite build` — rewrites the
generated files in its own version's format, and the container's Vite then
answers every page with a 500. So `/app/.svelte-kit` is a named volume
(`svelte_kit`, like `node_modules`), and host and container never touch each
other's. After pulling a change to `docker-compose.yml`, recreate the
container once with `docker compose up -d frontend`.

`npm ci` and `npm install` both run `svelte-kit sync` (the `prepare` script), so a fresh
clone gets the `.svelte-kit/tsconfig.json` that `frontend/tsconfig.json`
extends without needing the container.

## Go workflow

```bash
# Lint
golangci-lint run ./...

# Build (without Docker)
go build ./cmd/server
```

## Running tests

The suite is split into two layers:

- **Unit tests** — no DB, no env. Just `make test` (or `go test ./...`).
- **Integration tests** — guarded by the `integration` build tag. They talk
  to a real Postgres and wipe all user tables between cases (DELETE with
  foreign keys switched off, then every sequence back to 1: `truncateAll` in
  `handler/integration_harness_test.go`; a TRUNCATE of the ~60 tables cost
  130–270 ms a test), so they must point at a dedicated test database —
  never a dev or prod one.
  A mutating request sent through one of the harnesses (`serveGuarded` in
  `handler/log_coverage_board_integration_test.go`) is also checked: if it
  changes the board (assets, marginalia, ranks, laws, rumors, secrets) and
  writes no action-log post *of the matching kind* (`boardKindPosts` says which
  codes account for which change), the test fails and names the change. A test
  that calls an effect helper directly brackets the call with `guardEffect`.
  A legitimately silent route or helper goes in `silentBoardRoutes` with a reason.
  **The routes a test serves are the deployed ones.** The route table is
  `handler.Mount` (`handler/routes.go`); `cmd/server` calls it, and so does an
  integration test, through `mountedRouter(store, manager)`
  (`mountedDevRouter` adds the `/api/dev/*` shortcuts). Don't build a
  `chi.NewRouter()` and mount the two or three routes a test drives: a route
  left out answers 404, which reads as a refused request. A test that must hand a
  handler its own collaborator (the feedback test's notifier) may keep a small
  router and says why in a comment. Add or move a route in `Mount` and run
  `go test ./cmd/server -run TestRouteTable -update-routes` to regenerate the
  recorded list in `cmd/server/testdata/`; its diff is what a reviewer reads.
  A route that opens a transaction with `inTx` / `deps.InTx` needs a case in the
  held-broadcast table (`handler/broadcast_after_commit_integration_test.go`) or an
  entry in `heldSiteExempt`; `handler/held_routes_guard_test.go` fails without one.

Common commands:

```bash
make test               # fast Go unit tests
make test-integration   # needs Postgres; see "Test database" below
make test-frontend-unit # Vitest unit tests for pure-TS lib/* modules
make test-e2e           # Playwright end-to-end; needs the dev stack up
make vet                # go vet, both with and without the integration tag
make check-frontend     # svelte-check, ESLint and the Prettier check on the frontend
make check-fast         # vet + unit + frontend + workflow/shell/Python lint (no DB needed)
make lint-repo          # just the actionlint, zizmor, shellcheck, ruff and squawk part of that
make lint-migrations    # squawk on the migrations this change adds or edits (part of lint-repo)
make fix                # apply the repo linters' autofixes (ruff, zizmor, eslint, prettier); `make vet` fixes Go
make vulncheck          # govulncheck; needs the network, so not in check-fast (CI runs it)
make pr-precheck N=<n>  # review-pr's mechanical pre-checks for one PR
make pr-shots N=<n>     # download every screenshot in a PR body to a new directory, one line each
make bite FILE= FROM= TO= TEST=  # break FILE (literal swap, once), run TEST, restore: a new test must fail
make check              # everything, including integration and e2e
```

`make check` is the pre-commit gate. Use `make check-fast` if you don't
have Postgres up.

**A game rule computed in both Go and TypeScript** (the server decides, the
client predicts or displays) gets one shared JSON file of test cases, in
`game/testdata/`, that the Go suite and the Vitest suite both read. Never a
comment saying "mirrored in X, add it there too": a case added to one side
and forgotten on the other passes both suites and the two copies drift apart,
whereas a shared file puts every case through both implementations.

### Linting the frontend

ESLint ([frontend/eslint.config.js](../frontend/eslint.config.js)) runs inside
`make check-frontend`, after svelte-check; `npm run lint` in `frontend/` runs
it alone, and `npm run lint:fix` applies its few autofixes. It is tuned for the
bugs agents make silently, so the rule set is small on purpose:

- typescript-eslint and eslint-plugin-svelte `recommended`, plus
  `svelte/prefer-svelte-reactivity` (a plain `Map`/`Set` mutated in place and
  expected to re-render), `svelte/no-navigation-without-resolve` (links and
  `goto` go through `resolve()` so a renamed route is a type error) and
  `svelte/require-each-key` (key by a stable id; by position only for a fixed
  or append-only list, and say so).
- Three type-aware rules, which cost most of the lint time: `no-floating-promises`,
  `no-misused-promises`, `await-thenable`. A fire-and-forget call is written
  `void fn()` with a comment saying why it cannot reject unseen. The full
  `strictTypeChecked` set was tried and dropped: thousands of `no-unsafe-*`
  hits on untyped `res.json()`.
- A deliberately unused parameter starts with `_`. Every `eslint-disable`
  comment needs a reason after `--`, and one that no longer suppresses anything
  is itself an error.
- typescript-eslint supports TypeScript below 6.1, so moving to TypeScript 7
  means revisiting the type-aware block of the config.

`npm run lint` also runs [knip](https://knip.dev)
([frontend/knip.json](../frontend/knip.json)), the frontend's counterpart of the
Go `deadcode` target: files nothing imports, exports nothing imports, and
`package.json` dependencies nothing uses or lists. It follows imports across
the whole frontend (specs and `tests/shot.mjs` count as users), which ESLint's
`no-unused-vars` cannot do. `npm run knip` runs it alone; delete what it
reports. It needs `.svelte-kit/` (`npm ci` and `npm run check` create it).

- An export used only inside its own file is not reported
  (`ignoreExportsUsedInFile`): a stray `export` is harmless; a function nobody
  calls is the finding. Drop the `export` keyword when you notice one.
- A false positive is silenced in `knip.json` (`entry` for a file something runs
  by hand, `ignoreIssues` for an export a test reads as text, as
  `layoutTokens.test.ts` reads `breakpoints.ts`), never with a comment in the
  source.

`frontend/go.mod` holds no Go: it makes `frontend/` a separate Go module so the
Go tools stop at it. ESLint's dependency `flatted` ships a Go package, and
without the file `golangci-lint` lints it as ours.

### Linting migrations

squawk ([.squawk.toml](../.squawk.toml)) checks the Postgres migrations that a
change adds or edits: `make lint-migrations`, which `make lint-repo` runs. The
applied migrations are history and are not linted. Production applies a
migration when the server starts, with no human step in between, so a lock or a
breaking change is caught here before it merges. The rules are squawk's
defaults, less the timeout rules and a few that are noise at this app's size
(listed in the config). For a deliberate exception, put an inline ignore above
the statement, with the reason after a second `--`:

```sql
-- squawk-ignore ban-drop-column -- <why this drop is safe>
ALTER TABLE ... DROP COLUMN ...;
```

Locally a migration is compared with `origin/main`, so an uncommitted new file
is checked too; set `MIGRATIONS_BASE` to compare with another commit. CI
compares with the pull request's base branch.

### Formatting the frontend

Prettier ([frontend/.prettierrc.json](../frontend/.prettierrc.json), with
`prettier-plugin-svelte`) owns the layout of every `.svelte`, `.ts`, `.js`,
`.css`, `.json` and `.html` file under `frontend/src` and `frontend/tests`, and
the frontend's config files. `make check-frontend` fails on an unformatted file
(`npm run format:check`); `make fix` or `npm run format` in `frontend/` rewrites
them. Run it before you commit, so a diff holds only what you meant to change.
If `format:check` still fails after `npm run format`, run the format again: Prettier is
not always idempotent in one pass (one return type in the e2e helpers needs two).
ESLint's `eslint-config-prettier` keeps the two from fighting: ESLint owns
bugs, Prettier owns layout. Both are pinned exactly, because formatter output
shifts between minors.

Whitespace in `.svelte` markup is rendered, so reflowing text around an
inline element or an `{#if}` can add or drop a visible space. Where a line must
stay as written (a space-free run of inline elements, say), put
`<!-- prettier-ignore -->` on the line above it and say why in a comment.
Check a markup change at 375px, as with any other.

The reformat of the whole frontend is one commit; `.git-blame-ignore-revs`
names it so GitHub's blame skips it. That SHA only survives onto `main` because
PRs merge with a merge commit, so never rebase, squash or amend a branch that
carries one: it would name a commit that no longer exists. Locally, point git at
the file once:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

### Test database

The integration and e2e suites run against a dedicated `uneasy_test`
database (kept separate from the dev `uneasy` DB so tests can reset data
freely without touching your manual games). On a **fresh Postgres volume**
it's created automatically by `db/init/01-create-test-database.sql`, which
the image runs on first boot — so a `docker compose down -v` followed by
`docker compose up` recreates it for you.

If you have a pre-existing volume (created before that init script), create
it once by hand:

```bash
docker exec uneasy-db-1 psql -U uneasy -d postgres \
  -c "CREATE DATABASE uneasy_test;"
```

The Make targets default `TEST_DATABASE_URL` to that local instance.
Override it via `make test-integration TEST_DATABASE_URL=...` or by
exporting the variable.

### End-to-end tests (Playwright)

`make test-e2e` drives a real Chromium browser against a dedicated Go
server (`server-e2e` in `docker-compose.yml`) listening on port 8090 and
bound to the `uneasy_test` database. Your manual testing session on
`:8080` uses the dev `uneasy` database and is completely untouched —
E2E specs can seed and delete games (`/api/dev/seed`, `/api/dev/delete-game`)
freely without disturbing it.

**First-time setup** (one-time, after `npm ci`):

```bash
cd frontend
npx playwright install chromium   # ~90MB browser binary, not in node_modules
```

**Running:**

```bash
docker compose up -d          # stack must be running
make test-e2e
```

Specs live in `frontend/tests/e2e/`. Playwright config:
`frontend/playwright.config.ts`.

**A page that breaks without the spec noticing fails its test.** A spec can
keep passing over a half-drawn table, so
[`fixtures.ts`](../frontend/tests/e2e/fixtures.ts) listens to every page and
fails the test, naming the page and the stack, for any of three things:

- **The error boundary's fallback.** The table page's `<svelte:boundary>` logs
  what it catches as `[uneasy:boundary]`. A unit test requires every boundary
  to log through `logBoundaryError`, so a new one can't go unheard.
- **An exception nothing caught** (an event handler, an `$effect`, a promise
  nobody awaited). Always a failure; there is no allow-list for it.
- **A `console.error` that is not on the allow-list.** Chrome logs one for every
  4xx/5xx a page's own fetch gets, so the few specs that fake a server failure or
  cut the socket on purpose are named in
  [`allowedConsoleErrors.ts`](../frontend/tests/e2e/allowedConsoleErrors.ts),
  each with its spec, a pattern for the line and a reason. When a test fails on
  one you didn't expect, look at what logged it first. Add an entry only if the
  app is meant to log it, and keep it narrow: `make check-fast` fails when the
  list passes ten, names a spec that is gone, or points at a finished tracker
  item.

Delete a game through `deleteGame` (`helpers.ts`), not a raw request. Once a
test deletes its game, its still-open pages get 403s and 404s from a table that
no longer exists, and `deleteGame` tells the guard to stop counting console
errors from then on. A delete in the middle of a test, after closing its pages
(a helper that reseeds a game), passes `{ pagesOpen: false }` so the rest of the
test is still checked.

The guard covers the `page` fixture and every context made with
`browser.newContext()` or `browser.newPage()` inside a test or its
`beforeEach`/`afterEach` hooks, and runs on its own for every test. It does not
cover a page opened in `beforeAll`/`afterAll`, which run outside any one test
(no spec uses them today; if one does, give the guard a worker-scoped listener
or open the pages inside a test). Import `test` from it, never from
`@playwright/test`: `import { test, expect } from './fixtures'` (`'../fixtures'`
in `helpers/`; it re-exports the rest of Playwright, so one import line does
for everything). The unit suite (`src/lib/e2eFixtures.test.ts`, part of
`make check-fast`) fails a file that imports `test` from Playwright directly.

**Waiting in a spec: no `page.waitForTimeout`.** A fixed sleep is slow when it
is long and flaky when it is short, so ask what the spec is really waiting for:

- *A timer in the page* (a debounce, a long-press hold, the reconnect back-off,
  the 6s "Connection lost" notice, the two-second gap `ws.ts` puts between
  foreground reads): install Playwright's fake clock **before** `goto`
  (`await page.clock.install()`) and move it with `page.clock.runFor(ms)` or
  `fastForward(ms)`. Install it only in the specs that move time, and never
  `pauseAt`: left running, time also flows by itself, so loading and reconnecting
  behave as in life. It fakes the *page's* time only. The server and a refused
  socket are real, so after a `runFor`, wait on something visible (a socket
  closed, a title changed), never on a sleep. Each browser context has its own
  clock.
- *Something that should appear:* a web-first assertion
  (`expect(...).toBeVisible()`), or `animationsDone(page)` for a CSS
  animation or transition.
- *Something that should NOT happen:* prefer a signal over a time. A socket
  delivers in order, so `serverHasCaughtUp(frames, author, gameID)`
  (`helpers.ts`; the frames come from `watchFrames(page)` before the first
  `goto`) has the server say something later and waits for it: whatever it
  pushed earlier has arrived. `afterTwoFrames(page)` covers the page acting on
  an answer it was just handed. Where neither fits, a short real wait is fine,
  with a comment saying what it proves.

**Preflight.** Before any spec runs, `frontend/tests/e2e/globalSetup.ts`
fetches the base URL once. A healthy app passes silently. If the app is
unreachable, hangs for 15s, or returns a non-2xx status, the whole run stops
within about a second with one message (the status, the first line of the
response, and what to try), instead of ~150 specs each timing out at 30s. It
reads the same `E2E_BASE_URL` as the specs, so it checks a worktree's own
server when you point at one.

Note: `make test-integration` and `make test-e2e` both target
`uneasy_test`, so don't run them concurrently. `make check` runs them
sequentially, which is fine.

**`make test-e2e` cannot validate a worktree branch.** Both `server-e2e` and
`frontend` bind-mount `.` — the *main* checkout — into the container, so they
serve whatever is in your primary working tree regardless of which worktree
you run the command from. Run it from a branch in `.claude/worktrees/` and you
will be testing `main`'s code against your branch's specs, which either passes
for the wrong reason or fails for one. The Go integration tests have no such
problem: they exercise the handlers in-process, so they do test your branch.

To run e2e against a worktree, serve it yourself from its own binary and a
scratch database (never `uneasy_test`); every spec and `playwright.config.ts` read
`E2E_BASE_URL` (default `http://localhost:8090`, set in
`frontend/tests/e2e/baseUrl.ts`). The step-by-step recipe lives in one place, the
`test-worktree` skill (`.claude/skills/test-worktree/SKILL.md`).

#### The nightly run on GitHub Actions

CI (`ci.yml`) gates pull requests on `make check-fast` and the integration
suite, run as parallel jobs (`lint`, `integration`). A third job, `check`,
passes only when both did: it is the one status branch protection requires, so
a new CI job joins its `needs` list and the repository settings stay as they
are. CI does not run Playwright, so
[.github/workflows/e2e-nightly.yml](../.github/workflows/e2e-nightly.yml) runs
the whole e2e suite once a night (06:17 UTC) against the latest commit on
`main`. It never blocks a merge, and `main` is already live by the time it
runs: its job is to catch a stale spec or a bad merge within a day rather
than whenever someone next runs `make test-e2e` by hand. It stays nightly only
(owner, 2026-11-26): every failed night from 2026-11-09 to 2026-11-26 was the
runner image or a test timing race, so a gate on every PR would have blocked
good PRs and caught no bug.

The job does what the worktree recipe above does, on a clean runner: `make
build` (the production binary with the frontend embedded, so no Vite), starts
`./server` on `:8090` against a throwaway Postgres container, waits for it to
answer, installs Chromium, then runs `npm run test:e2e` with `CI=true`. The
suite runs serially with **no retries**, deliberately: for the first weeks the
point is to see how flaky it really is, and a retry would hide that.

**What a failure looks like.** The run goes red on the Actions tab. A
*scheduled* failure also opens one GitHub issue, "Nightly e2e run failed on
main", labelled `nightly-e2e`, with the run link, the commit, the step that
failed, the failing spec names and a compare link from the last passing
night. Later failures comment on that same issue rather than opening more,
and the first passing night closes it. Manual runs and the PR self-test never
open or close issues.

**Reading the artifacts.** On a failure the run page's *Artifacts* section
(kept 14 days) has `e2e-failure`, containing:

- `frontend/test-results/<spec>/trace.zip`, one per failed spec. Unzip the
  artifact and, from `frontend/`, run `npx playwright show-trace <trace.zip>`
  to step through the page, the network calls and the console as the test saw
  them.
- `frontend/test-results/report.json`, Playwright's JSON report (the source of
  the spec names in the issue).
- `server.log`, the Go server's output for the whole run.

**Reproducing it locally.** Check out the commit named in the issue in a
worktree and follow the `test-worktree` recipe (private database, `make
build`, your own server, `E2E_BASE_URL`), running just the failing spec.
That is the same server, binary and browser the nightly used, minus the
runner. Add `CI=true` to get the same reporters.

**Running it by hand.** Actions tab → *e2e-nightly* → *Run workflow* (pick a
branch), or `gh workflow run e2e-nightly.yml --ref <branch>`. Editing the
workflow file in a PR also runs it once on that PR, as a self-test.

### Test health

`make test` and `make test-integration` should both pass clean on a fresh
checkout (against a dedicated `uneasy_test` database). If `make
test-integration` shows red, treat it as a real failure to investigate —
there is no longer a list of expected/known-failing tests to discount.

## Dependency updates

[.github/dependabot.yml](../.github/dependabot.yml) makes Dependabot open
version-update pull requests, so upgrades don't wait for a sweep:

- npm (`frontend/`), Go modules and GitHub Actions: weekly. Minor and patch
  updates arrive as one grouped pull request per ecosystem; each major is its
  own pull request.
- The `Dockerfile`s and `docker-compose.yml`: monthly.
- Every entry waits seven days after a release before proposing it (`cooldown`),
  so a compromised release is usually pulled before a pull request asks for it.
- Commit messages read `deps(<ecosystem>): …`.

Dependabot's pull requests get the same CI as any other, with a read-only token
and no secrets. `ci.yml` uses no secrets, so nothing is missing for them.

**Stays manual.** Dependabot ignores these on purpose:

- **Node.** `frontend/.nvmrc`, `engines`, `node-version` in the workflows, the
  `Dockerfile`'s frontend stage, the `frontend` image in `docker-compose.yml`, and
  `@types/node`. Move them together (see
  [Frontend dependencies and Node](#frontend-dependencies-and-node)).
- **Go.** Every Go release, minor as well as major, moves the `go` line in
  `go.mod`, the `golang` images in `Dockerfile` and `Dockerfile.dev`, and CI's
  `setup-go` (which reads `go.mod`) together, by hand. Dependabot ignores the
  `golang` image's minor and major bumps. Go module updates still arrive as usual.
- **Postgres.** A major needs the dump-and-restore.
- **The Makefile's tool pins** (actionlint, zizmor, shellcheck, ruff, squawk,
  govulncheck, golangci-lint, deadcode). Dependabot cannot read a version out of
  a Makefile. Bump them by hand in the pins at the end of the Makefile.

**A pull request that bumps `@sveltejs/kit`** needs the update-banner check
that no automated test covers. SvelteKit's version check runs only against a
production build, so build the app twice (old and new), swap the server under an
open tab, refocus the tab, and see the banner. This is the deploy check from #325.

## Generating typed SQL (sqlc)

The `db/queries/*.sql` files define queries that `sqlc` compiles to typed Go.

```bash
# Install sqlc
go install github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1

make sqlc      # regenerates db/gen/ from queries + migrations
```

## Tuning the Prologue points

Every number the Prologue's points use lives in one file, `game/prologue_points_values.json`
(what each value means is in `game/prologue_points_values.go`). Edit it, then run:

```bash
make points-values   # rewrites frontend/src/lib/prologue/pointsValues.ts, the client's copy
```

and commit both files. The Go suite fails while the two disagree. Nothing else changes: the server
alone computes the totals and the order and sends them, the database stores each slot's kind
(moved or held) rather than its score, and the tile previews and the help read the generated copy.
The tests of the rule score by `game/testdata/prologue_points_values.json`, a fixed copy, so a tweak
does not touch them.

## Project layout

```
cmd/server/   — entry point (main.go)
cmd/hashpw/   — one-off bcrypt-hash generator for manual password resets
db/           — migrations, sqlc query files, manual store, migration runner
handler/      — HTTP handlers (one file per resource)
hub/          — WebSocket hub: Manager + Hub + Client
middleware/   — HTTP middleware (cookie auth)
model/        — shared data types and WebSocket message constants
frontend/     — SvelteKit SPA (Svelte 5, adapter-static, ssr: false)
```

## Frontend dependencies and Node

**Node 26 everywhere.** `frontend/.nvmrc` pins it; the production `Dockerfile`'s
frontend stage, the dev `frontend` container and CI (`node-version` in
`.github/workflows/ci.yml`) all use the same major, so CI tests the Node that
ships. `engines` in `frontend/package.json` says `>=26`: npm warns on an older
Node but does not refuse (`engine-strict` is deliberately not set). A move to a
new Node major means editing each of those places, plus `engines`, together.

**`node_modules` follows the lockfile by itself.** Every `make` target that runs
frontend tooling (`frontend`, `check-frontend`, `test-frontend-unit`, `test-e2e`,
and so `check-fast` and `check`) first runs `make frontend-install`. That
compares a hash of `frontend/package-lock.json` with the one the last `npm ci`
left in `frontend/node_modules/.installed`. When they differ — after a `git
pull` that bumped a dependency, in a fresh worktree, or after you delete
`node_modules` — it runs `npm ci`; when they match, nothing happens. Each
worktree has its own `node_modules`, so each installs once. Before this, nothing
refreshed a checkout's `node_modules` after a lockfile bump, so `make check`
could test an older SvelteKit than CI did.

Things worth knowing:

- Force a reinstall with `rm frontend/node_modules/.installed`.
- It is the lockfile's contents that count, not its timestamp. The dev
  container runs `npm install` every time it starts, which rewrites
  `package-lock.json` with the same bytes and a new timestamp; that does not
  trigger a host reinstall.
- `npm install <package>` changes the lockfile, so the next `make` target runs
  one `npm ci` over it. That is intended: the copy you test then matches what
  CI installs.
- The dev containers are otherwise unaffected. A host `npm ci` empties
  `frontend/node_modules` but leaves the directory in place, so the `frontend`
  container keeps seeing its own `node_modules` volume. After a Node major
  changes, recreate that container with `docker compose up -d frontend`. If it
  then misbehaves (the volume can hold packages built under the old Node), run
  `docker compose down`, `docker volume rm uneasy_node_modules`, then
  `docker compose up -d`.

## Frontend dependency security

npm supply chain attacks are a real and active threat (the axios package was
compromised by a North Korea-nexus actor in March 2026 via a hijacked
maintainer account). Three practices are enforced in this project to limit
exposure:

**1. `frontend/.npmrc` sets `save-exact=true`.**
Any `npm install <package>` you run will write an exact version to
`package.json` (e.g. `"vite": "6.0.7"`) rather than a caret range
(`"vite": "^6.0.7"`). Caret ranges allow silent patch-level updates on a
fresh install; exact pins don't.

**2. `package-lock.json` must be committed to git.**
Never add it to `.gitignore`. The lockfile is the actual version lock.
`npm ci` — used in the production Dockerfile — reads the lockfile exactly
and fails if `package.json` and the lockfile are out of sync. This means
what you develop locally is byte-for-byte what gets deployed.

**3. Use `npm ci`, not `npm install`, in any non-interactive context.**
The production `Dockerfile` and CI already do this, and the `Makefile` does it
for you (see above). `npm install` is fine for local dev (adding new
packages, etc.) but `npm ci` is appropriate anywhere the build should be
reproducible.

**Adding a new package:**
```bash
cd frontend
npm install <package>   # .npmrc ensures exact version is saved
# commit both package.json AND package-lock.json
```

**Checking for a compromised transitive dependency:**
```bash
cd frontend
npm ls <package-name>   # e.g. npm ls axios
```

## Environment variables

| Variable       | Default                                              | Notes                          |
|----------------|------------------------------------------------------|--------------------------------|
| `DATABASE_URL` | required                                             | Postgres connection string     |
| `PORT`         | `8080`                                               | HTTP listen port               |
| `DEV_MODE`     | `false`                                              | Proxy frontend to `VITE_URL`   |
| `VITE_URL`     | `http://localhost:5173`                              | Vite dev server address        |
| `UNEASY_DEV`   | unset                                                | If `1`, mounts `/api/dev/*` shortcuts (see below) and Go profiling at `/debug/pprof/*`, and (like `DEV_MODE`) logs one `db trace` line per API request — `queries=N trips=T row_state_trips=R db_ms=X`, where `trips` is the serial chain of round trips, the number that decides latency against the remote production database, and `row_state_trips` is how much of it was spent before `row_state.changed` went out, which is what the table waits on for a turn's next step (`middleware/querytrace.go`) |
| `PUBLIC_ORIGIN`| unset                                                | Public URL the server is reachable at, e.g. `https://uneasy.example`. Unset = dev behavior (cookies without `Secure`, no HSTS, WebSocket accepts any Origin). When set with an `https://` scheme: session cookies get `Secure`, responses get HSTS, and the WebSocket handshake only accepts that host as Origin. Passkeys are bound to its host (the WebAuthn relying-party id), so changing it in production strands every passkey made before (`handler/passkeys.go`). Unset, passkeys work from any `http://localhost:<port>` page; open dev as `localhost`, not `127.0.0.1`, which WebAuthn refuses. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | unset | Web-push signing keypair (adr/NOTIFICATIONS_PLAN.md). Unset in dev: turn notifications are logged to stdout instead of sent. Generate once with the one-off snippet below. |
| `VAPID_SUBJECT`  | unset | Contact info sent to the push service (a `mailto:` address or an `https://` URL), e.g. `mailto:you@example.com`. |

One-off VAPID keypair generation — save as a scratch `main.go` inside `uneasy/` (it already depends on `webpush-go`) and `go run` it once:

```go
package main

import (
	"fmt"

	webpush "github.com/SherClockHolmes/webpush-go"
)

func main() {
	priv, pub, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		panic(err)
	}
	fmt.Println("VAPID_PUBLIC_KEY=" + pub)
	fmt.Println("VAPID_PRIVATE_KEY=" + priv)
}
```

## Health check & database backups

`GET /healthz` returns `200 ok` without touching the database — point hosting
platform health checks here. Keep it DB-free: a health check that queries
Postgres would keep a scale-to-zero database (e.g. Neon) awake around the
clock.

[.github/workflows/db-backup.yml](../.github/workflows/db-backup.yml) takes a
weekly encrypted `pg_dump` of the production database and stores it as a
GitHub Actions artifact (90-day retention). It skips cleanly until two
repository secrets are configured — set these at deploy time:

| Secret | Purpose |
|---|---|
| `PROD_DATABASE_URL` | Postgres connection string for the production DB |
| `BACKUP_PASSPHRASE` | Encrypts dumps (artifacts are visible to anyone who can see the repo) |

Restore instructions are in a comment at the top of the workflow file.

The workflow's last step records its finish time in the production database
(`ops_backup_status`, one row, written with the same `PROD_DATABASE_URL`). A
disabled workflow can't report itself, so the server reads that row once a day
and posts to Discord if the last backup is over 8 days old.

### Alerts

Two server-health messages go to the Discord webhook (`DISCORD_WEBHOOK_URL`, the
one feedback uses); the runbook ([OPERATIONS.md](OPERATIONS.md#alerts-what-reaches-discord-and-what-to-do))
says what to do about each:

- **Database failing / recovered** (`ops/dbfailure.go`, `ops/tracer.go`): a tracer on
  the pgx pool sees every query and connection attempt, so failures are noticed
  without any query of the monitor's own. One message at the first failure, at most
  one an hour while it continues, one on recovery.
- **Backup overdue** (`ops/backupwatch.go`): checked from the notify ticker in the
  12:00 UTC hour, at most one message a day, so it adds no database wake-ups and
  a redeploy can't repeat it.

Neither runs a query to find out whether the database is up: anything that did
would keep Neon awake. In dev, `DISCORD_WEBHOOK_URL` is unset and the messages
are logged instead. Tests use a fake clock and a fake poster, so none sends a real
message.

## Dev testing workflow

Manual UI testing usually means juggling several "players" at once. With
`UNEASY_DEV=1` (already set in `docker-compose.yml`) the server exposes a
few shortcuts that make this painless:

| Endpoint | Purpose |
|---|---|
| `POST /api/dev/login?username=foo` | Find or create the account `foo`, open a session, set the cookie. No code required. |
| `POST /api/dev/seed` | Create a game in a given phase (`main_event` / `shake_up` / `prologue_closing`) with named players, each holding one asset of every type. `prologue_closing` parks the game at the prologue's "The Stage is Set" step with no Public Record board yet (so an all-ready advance runs cleanly). Every seeded game (the Prologue's middle, below, excepted) also gets one sample law + rumor so the laws/rumors UI isn't blank — pass a `"laws"`/`"rumors"` array to override (`[]` for none). See the `DevSeed` doc comment for the body shape. **The middle of the Prologue:** `prologue_choosing` (`"round"` 1–3, default 1; `"claims"` 0 to players−1, default 1: the claims already made in that round, so the game is mid-round; earlier rounds are complete) and `prologue_last_claim` (round 3 with one claim left: that claim ranks the three tracks by points inside its own transaction and the game goes straight to the closing, whose scores `GET …/prologue/closing-state` serves). Both take `"players"` (2–5) and nothing else. They reach the state by running the real claim route over a fixed pick list (`devProloguePicks` in `handler/dev_prologue.go`; players claim in seat order), not by writing rows, so a rule change flows through the seed. Log in as each seated player with `/api/dev/login`. |
| `POST /api/dev/advance-row` | Jump a game's `current_row` — `{"plan_id":N}` (to that plan's row) or `{"game_id":N,"row":R}`. Lands you on a prepared plan's resolution row without clicking through the rows between. |
| `POST /api/dev/force-roll` | `{"roll_id":N,"outcome":"mar"}` (or `"make"`, or an exact `"result":K`) — force an open dice roll to a chosen outcome and resolve it through the real path. The dice are genuinely random, so without this the **mar** branch of every rolled plan — half of its resolution UI — can't be reached on demand. |
| `POST /api/dev/crown` | `{"game_id":N,"player_id":N}` — seat a monarch at a seeded table the way the Prologue's title claim does: a new peer ("The Crown") owned by that player, bearing the monarch title, with the throne-established gate tripped. Broadcast live and posted to the log. For testing a table with a reigning monarch (Propose Decree's signatory and council). |
| `POST /api/dev/take-asset` | `{"asset_id":N,"player_id":N}` — move an asset to a player the way a plan's take does (secret visibility, `asset.taken` log line, main-character gate). Players have no raw take route. |
| `POST /api/dev/tear-marginalia` | `{"asset_id":N,"position":1-4,"player_id":N}` — tear one marginalia the way a plan's break does (destroys the asset on the last one, logs it). Players have no raw tear route. |
| `POST /api/dev/delete-game` | `{"game_id":N}` — hard-delete a single game and all its data (cascade), leaving accounts and other games intact. The everyday cleanup tool. |
| `POST /api/dev/tables/{id}/assets` | Create an asset owned by the calling player, with one marginalia (`{asset_type, name, is_main_character?, marginalia: ["text"]}`), at any moment and outside any plan, which no player can do. Tests use it to seed a board play would not reach. The app never calls it. |
| `POST /api/dev/assets/{assetId}/leverage` | Leverage an asset the caller owns with no roll behind it, the way a roll's commit does (posts the usual `asset.leveraged` line). Refuses an already-leveraged or destroyed asset. Tests only. |

`force-roll` works *with* the production resolution path rather than around
it: it pre-sets the die faces (`rollAndCancelDice` keeps a face that is
already set — the same hook Propose Duel's bout dice use), then runs the real
stage machine, so `roll.resolved`, the chat post, `applyAutoChoiceOnRoll` and
the row-state recompute all fire and a watching browser updates live. It
refuses what it can't deliver: a mar at difficulty 1, or a result above the
actor's dice count. Note that it overwrites *every* face on the roll — forcing
a Propose Duel final roll discards the dice tucked under the staked assets, so
force a duel by picking its bouts instead.

**In a Playwright spec**, `frontend/tests/e2e/helpers/prologue_claim.ts` is the one place a spec gets into the Prologue. `seedPrologueChoosing(names, {round, claims})` and `seedPrologueLastClaim(names)` (round 3 with one claim left: that claim ranks the tracks by points and the game goes straight to the closing) wrap the two seeds, and `seatPlayers` gives each seated player a logged-in browser context. For a table whose picks the spec chooses, `openPrologue` makes one the way players do and `claimTurns(gameID, seats, count, picks?)` claims in turn. It keeps its place on each seat (`Seat.claimed`), so a second call carries on rather than re-picking a claimed tile. `claimTile` is one claim, and `expectedOutcomes` reads the make/take/ANY rule from `src/lib/prologue/choosing.ts` (`slotOutcome`), so the browser side has one copy of it. Prefer them to a new claim driver. A few specs keep an inline claim on purpose, because they assert on its exact texts or timing (`prologue_slots.spec.ts`, `prologue_claim.spec.ts`); a spec that does not should use the helper. `claimTile` does not advance `Seat.claimed`, so a spec that mixes it with a later `claimTurns` starts that call from the wrong place in the pick list.

There is deliberately **no** "wipe everything" endpoint: that was too easy
to fire by accident. To wipe your entire local dev database (always
manually, never via an AI tool), use:
`docker exec uneasy-db-1 psql -U uneasy -d uneasy -c "TRUNCATE accounts, games RESTART IDENTITY CASCADE;"`
— or `docker compose down -v` for a full volume reset (note: that also drops
`uneasy_test`, which the init script then recreates on the next `up`).

These routes are only mounted when `UNEASY_DEV=1`, so production binaries
will 404 on them.

### A quick note on POST vs GET

The dev endpoints are `POST`, not `GET`. Typing a URL into the browser's
address bar always sends a `GET`, so visiting
`http://localhost:8080/api/dev/login?username=alice` directly will return
`405 Method Not Allowed` (or 404). You need to actually issue a `POST`.
The two easiest ways are shown below — pick whichever you prefer.

### Running multiple players in parallel

Each browser profile (Chrome incognito window, Firefox container tab, or
a different browser entirely) is its own cookie jar, so each can hold a
different player's session.

**Option A — from the browser's DevTools console (recommended).**
This is the most convenient way, because the cookie the server sets in
the response is automatically stored by the browser you're already using.

1. Open the browser profile you want to be "alice."
2. Navigate to `http://localhost:8080` (any page on that origin works —
   the cookie is scoped to the origin, not the path).
3. Open DevTools (`Cmd+Option+I` on macOS) and click the **Console** tab.
4. Paste and run:

   ```js
   await fetch('/api/dev/login?username=alice', { method: 'POST' });
   ```

   You should see a `Response` object logged with `status: 200`. The
   session cookie is now set in this profile.
5. Navigate to `http://localhost:8080/profile`. You should be logged in
   as alice.

Repeat in a second profile/incognito window with `username=bob`. Now you
have two browsers logged in as different players. Create a table in
alice's window, copy the join code, join it from bob's.

**Option B — from a terminal with curl.**
Useful for scripting, but slightly more steps because you have to move
the cookie into the browser yourself:

```bash
curl -X POST -c cookies.txt http://localhost:8080/api/dev/login?username=alice
```

`-X POST` sets the method; `-c cookies.txt` saves the response cookies
to a file. Open `cookies.txt` and find the `session` (or similar) cookie
value, then in your browser's DevTools go to **Application → Cookies →
http://localhost:8080** and add it manually. Option A is almost always
faster.

### Logging in normally

The dev shortcut bypasses the code check, but the regular sign-up /
login flow at `/signup` and `/login` still works in dev. Use it when
you're testing the auth UI itself; use the dev shortcut when you just
need a session and don't care which one.


### Driving a plan to its resolution (`cmd/plandriver`)

Setting a plan's *resolution* up by hand is a dozen requests, and each plan
wants a different prepare payload. `plandriver` does it one way for all
twelve, so two people looking at the same plan see the same board.

```bash
go run ./cmd/plandriver setup make_demands -force mar
go run ./cmd/plandriver setup chronicle_histories
go run ./cmd/plandriver force 301 mar     # once a pre-roll plan has a roll
go run ./cmd/plandriver cleanup 301
```

It seeds a three-player main-event game, logs everyone in, prepares the plan
with the fields that plan actually validates, fast-forwards the record to its
row, and prints the table URL.

Make Demands opens a narration first (the demander says why they want control;
its code's "pre-roll" means the leverage and keep-or-change windows on the target
plan), and `setup -force` completes it with a stock line (`demand-narrate`), so
`-force` still reaches a forced roll in one command; without `-force` it is left at
the narration. The other eleven open a pre-roll step first and have no dice yet:
drive that step — through the UI, or over the plan's own extra routes
(`sp-cast-roll`, `sr-cast-roll`, `seek-cast-roll`, …) — then run `force`. Make War and
Clandestinely Liaise have no row at all until their simultaneous delay reveal
is answered. The tool says which kind you got.

A few things it encodes so you don't rediscover them:

- **Preparing a plan auto-passes focus** to the next player, and only the
  focus player may prepare. That is why Make Demands takes two turns: one
  player lays down a target plan (handing focus on), the next demands it. A
  raw `advance-row` does *not* rotate focus.
- **Each preparer plays a placeholder scene first.** The server opens
  `prepare-plan` and `refresh-assets` only once the turn's scene is over, as in
  play, so the tool sets and ends one scene per preparer before it prepares.
  Any script of your own that prepares from a fresh seed must do the same (POST
  `/scenes` with a `situation`, then `/end-scene` with a `record_line`).
- Exchange Courtiers needs **both** `target_player_id` and `target_asset_id`.
- A dev-seeded retinue holds exactly one peer — the main character — so
  peer-targeting plans trip the MC-replacement gate unless you add one. The
  tool warns when it has had to fall back to an MC.

### The styleguide (`/dev/styleguide`)

Every token and shared component, in each state, on one page: open
<http://localhost:8080/dev/styleguide> (or the same path on any server). It needs no
login and no seeded game, and it ships to production unlinked. Use it to check a
shared piece at 375px and at desktop width, and to see which piece already does the
job before writing new CSS. See
[style/components/styleguide-page.md](style/components/styleguide-page.md) for how
it stays true.

### Screenshotting a table as a given player (`frontend/tests/shot.mjs`)

The session cookie is per-origin, so one browser is one player: seeing what
*another* player sees means logging in again, which replaces the cookie in
every tab at once. Each run of `shot.mjs` launches its own Chromium with its
own cookie jar instead, so any number can run at once and nobody becomes
anybody else.

```bash
cd frontend
node tests/shot.mjs --game 331 --as alice --label sp-01-mar-options
node tests/shot.mjs --game 331 --as bob   --label sp-01-bob-view --width 1280
node tests/shot.mjs --game 331 --as carol --text-only
node tests/shot.mjs --game 331 --as bob   --label sp-01-first-screen --viewport-only
```

Writes `<out>/<label>.png` (full page, 375px wide by default — mobile first;
`--viewport-only` takes just the window, 375×812 unless `--width` and
`--height` say otherwise) and prints the page's visible text and any console errors. The text is
usually enough to tell which state you landed in.

`--click <text>` is available for client-side UI state (expanding a section,
opening an overlay). Anything the server records should be driven over the
API instead: every run starts from a fresh context, so a click sequence would
be replayed — and re-submitted — each time.

Needs the Chromium binary (`npx playwright install chromium`, the same
one-off the e2e suite needs).

### Example: jumping to Plan preparation

In the console: 

```js
// 1. Become alice in THIS window
await fetch('/api/dev/login?username=alice', { method: 'POST' });

// 2. Seed a 2-player main-event game (each player gets one asset of every type)
await (await fetch('/api/dev/seed', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ phase: 'main_event', players: ['alice', 'bob'] })
})).json();   // ← note the game_id it logs

// 3. Jump that game to a resolution row
await (await fetch('/api/dev/advance-row', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ game_id: 1, row: 9 })   // or { plan_id: N }
})).json();
```
