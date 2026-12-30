# Development Guide

Go + Svelte web adaptation of the TTRPG. This file covers setting up and
running the project locally; everything else, from tests to the dev
shortcuts, has a file of its own under `docs/development/`, and [The rest of
the guide](#the-rest-of-the-guide), at the end, says which to read when. For
the project pitch and license, see the [top-level README](../README.md); for
running and administering a live instance, see [OPERATIONS.md](OPERATIONS.md).

## First-time setup

You need: **Go 1.27+**, **Node 26**, **Docker Desktop**, **golangci-lint**, and the repo linters (`make tools-install`).
`frontend/.nvmrc` pins the Node major (`nvm use`, `fnm use` and similar read it);
see [Frontend dependencies and Node](development/dependencies.md#frontend-dependencies-and-node).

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

This starts four services (containers are named `uneasy-<service>-1`):
- **db** — Postgres on port 5432 (user and database `uneasy`)
- **server** — Go API on port 8080 (with Air hot-reload)
- **server-e2e** — the same server on port 8090, on the `uneasy_test` database,
  for Playwright ([End-to-end tests](development/e2e-tests.md))
- **frontend** — Vite dev server on port 5173 (with HMR)

Open http://localhost:8080. The Go server proxies all non-API requests to Vite,
so you get a single origin with hot module replacement on the frontend. Vite's
own `:5173` has no `/api`, so a page opened there can't sign in or load a table.

`docker compose logs server` shows the Go side (builds, migrations, request
errors) and `docker compose logs frontend` Vite's; `docker compose restart
server` rebuilds the Go server when Air didn't.

**The `frontend` container keeps its own `.svelte-kit/`.** `./frontend` is
bind-mounted into the container, so without care the container and your host
would share `frontend/.svelte-kit/` (SvelteKit's generated files). They don't
share a SvelteKit *version*, though: the container installs the lockfile's, and
your host's `node_modules` can lag behind it until a `make` target refreshes it
(see [Frontend dependencies and Node](development/dependencies.md#frontend-dependencies-and-node)). Any host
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

## Generating typed SQL (sqlc)

The `db/queries/*.sql` files define queries that `sqlc` compiles to typed Go.

```bash
# Install sqlc
go install github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1

make sqlc      # regenerates db/gen/ from queries + migrations
```

`make sqlc` touches no database: it reads the migrations only to learn the
schema. The server applies migrations itself when it starts (`db/migrate.go`);
they are embedded in the binary at build time, so a running server sees only
the migrations it was built with. Air doesn't watch `db/migrations`, so after
editing one, `docker compose restart server`. A migration that fails stops
the server, with the error in its log.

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

## Code health

```bash
make health
```

One screen on where the code is growing or getting harder to work in: the
growing files, copied and complicated frontend code, linter exceptions and the
tracker's recurring causes, against 30 days of git history. It is a report to
pick a refactor from, not a check: nothing in it fails a build. The coordinator
looks about monthly, and `make tracker` marks a look that is over 30 days old
(the `coordinate` skill).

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

## The rest of the guide

Read the file for what you are doing. A new subject gets a file of its own in
`docs/development/` and a line below, rather than a section in this file:
`make docs-check` fails on a file with no line here, or one over 25 KB.

- **Running tests** — the unit and integration layers, the `make` targets, the
  frontend and migration linters, Prettier, the test database, or a test that
  goes red: [development/testing.md](development/testing.md).
- **End-to-end tests** — Playwright: running a spec, against a worktree's own
  server, or reading a failure of the nightly run:
  [development/e2e-tests.md](development/e2e-tests.md).
- **Dev testing workflow** — the `/api/dev/*` shortcuts (seed, log in, advance a
  row, force a roll), several players at once, `cmd/plandriver`,
  `/dev/styleguide` or `shot.mjs`:
  [development/dev-testing-workflow.md](development/dev-testing-workflow.md).
- **Dependencies** — Dependabot's pull requests, a bump made by hand, Node's
  version, or an `npm audit` finding:
  [development/dependencies.md](development/dependencies.md).
- **Environment, health check and backups** — an environment variable, VAPID
  keys, `/healthz`, the database backup or the Discord alerts:
  [development/environment-and-health.md](development/environment-and-health.md).
