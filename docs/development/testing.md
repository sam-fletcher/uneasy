# Running tests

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
  A write route also needs a class in the move audit: an entry in `auditedMoves`
  (`handler/move_audit_moves_integration_test.go`) with the phases it is open in,
  or a line in `noGameRoutes` (`handler/move_routes.go`) if it changes no game;
  `TestMoveAudit_EveryRouteIsClassified` fails without one. The server reads that
  list too: a write route not in it is a move, and ends the caller's mutes.

Common commands:

```bash
make test               # fast Go unit tests
make test-integration   # needs Postgres; see "Test database" below
make play-games SEEDS=300  # whole games to find a stuck one (nightly, not test-integration); SEED=n replays one
make test-race          # the hub's tests under -race (part of check-fast)
make test-frontend-unit # Vitest: lib/* modules, and components rendered to HTML
make test-e2e           # Playwright end-to-end; needs the dev stack up
make vet                # go vet, both with and without the integration tag
make check-frontend     # svelte-check (a warning fails it; it sees none from .svelte.ts modules), ESLint and the Prettier check on the frontend
make private-e2e SPEC=x.spec.ts   # browser specs against this checkout, on its own server and database
make pr-combine N="600 601"       # open PRs merged onto main in a throwaway copy, then check-fast there
make check-fast         # vet + unit + frontend + workflow/shell/Python lint (no DB needed)
make lint-repo          # just the actionlint, zizmor, shellcheck, ruff and squawk part of that
make lint-migrations    # squawk on the migrations this change adds or edits (part of lint-repo)
make fix                # apply the repo linters' autofixes (ruff, zizmor, eslint, prettier); `make vet` fixes Go
make vulncheck          # govulncheck; needs the network, so not in check-fast (CI runs it)
make image-check        # build the production image and start it; needs Docker, so not in check-fast (CI runs it)
make pr-precheck N=<n>  # review-pr's mechanical pre-checks for one PR
make pr-shots N=<n>     # download every screenshot in a PR body to a new directory, one line each
make leftovers          # list finished worktrees and their databases; REMOVE=1 removes what it lists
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

**A Svelte component can be unit-tested with no extra library.**
`render` from `svelte/server`, with `createRawSnippet` from `svelte` for any
snippet props, renders a component to an HTML string inside plain Vitest
(`ChecklistRow.test.ts` is the model). Put the test beside the component:
Vitest picks up `*.test.ts` under `src/lib` and `src/routes`. It checks markup
(elements, aria attributes, which branch drew, where a snippet landed), but a
server render runs no handlers and no effects, so a click and what it calls
belong in an e2e spec.

**`make vet` rewrites pointer helpers.** It runs `go fix`, whose `newexpr` fix
marks a helper that returns a pointer to a local (`func ptr[T any](v T) *T {
return &v }`, or `x := e; return &x`) as `//go:fix inline`, rewrites every
call to `new(expr)`, and leaves the helper unused, which the linter then fails.
Write `new(expr)` at the call instead; reverting by hand only lasts until the
next `make check-fast`.

**CI timings drift, so measure several runs.** The `integration` job is the
long pole of a PR's CI (`ci.yml` says why). `gh run view <id> --json jobs`
gives each step's time; compare a step across several runs, never two single
runs, because the same step varies by minutes on GitHub's runners.

**Keep the suites quick.** Targets on GitHub: the `integration` job in about
5 minutes, each half of the nightly browser run in about
11 ([e2e-tests.md](e2e-tests.md), "Keeping it quick"). `gh run
list --workflow ci.yml` shows how long whole runs take. To find the slow Go
tests, run a package with `-json` (or `-v`) and sort by the elapsed time; a
test that is slow only in a full run is usually waiting on what earlier tests
left in the database.

## Linting the frontend

ESLint ([frontend/eslint.config.js](../../frontend/eslint.config.js)) runs inside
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
([frontend/knip.json](../../frontend/knip.json)), the frontend's counterpart of the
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

## Linting migrations

squawk ([.squawk.toml](../../.squawk.toml)) checks the Postgres migrations that a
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

**A view pins the columns it reads.** Postgres refuses to drop or retype a
column a view depends on, and squawk can't see it: the migration simply fails
when the server starts. A migration that changes a column `revisable_secrets`
(migration 082) reads drops the view and recreates it in the same migration.

Locally a migration is compared with `origin/main`, so an uncommitted new file
is checked too; set `MIGRATIONS_BASE` to compare with another commit. CI
compares with the pull request's base branch.

## Formatting the frontend

Prettier ([frontend/.prettierrc.json](../../frontend/.prettierrc.json), with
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

## Test database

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

## Test health

`make test` and `make test-integration` should both pass clean on a fresh
checkout (against a dedicated `uneasy_test` database). If `make
test-integration` shows red, treat it as a real failure to investigate —
there is no longer a list of expected/known-failing tests to discount.

