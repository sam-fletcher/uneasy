---
name: test-worktree
description: Run the app, the integration suite, or the Playwright e2e specs against the code in a git worktree (anything under .claude/worktrees/) instead of the main checkout. Use before reporting worktree work as verified, whenever you need a browser or an API to hit a worktree's own code, and when choosing which database a test run may use.
---

# Testing a worktree's own code

The docker stack does **not** run your worktree. The `server` (`:8080`),
`server-e2e` (`:8090`) and `frontend` containers bind-mount the **main
checkout**, so anything that talks to those ports exercises `main`'s code,
whichever folder you run the command from. A test that hits them from a
worktree either passes for the wrong reason or fails for one.

What does and doesn't need a private server:

| Check | Tests your worktree as-is? |
|---|---|
| `make check-fast` (lint, Go unit, svelte-check, Vitest) | **Yes** — runs in-process from your folder |
| `make test-integration` | **Yes** — in-process — but mind the database (below) |
| `make test-e2e`, `cmd/plandriver`, `frontend/tests/shot.mjs` at their default ports | **No** — they hit the containers, i.e. `main` |

## Databases

`uneasy_test` is shared by everyone: the integration suite **TRUNCATEs** it,
and the `server-e2e` container serves it. Two sessions using it at once
corrupt each other's runs. So in a worktree, always use a private database
named after your branch, and drop it when you're done.

There is no `createdb` on the host; create and drop through the db container:

```bash
DB=uneasy_$(git branch --show-current | tr -c 'a-z0-9\n' '_')
docker exec uneasy-db-1 psql -U uneasy -d postgres -c "CREATE DATABASE $DB;"
# … run things …
docker exec uneasy-db-1 psql -U uneasy -d postgres -c "DROP DATABASE $DB WITH (FORCE);"
```

Migrations apply themselves when the server starts and when the integration
harness connects, so a fresh empty database is fine. golang-migrate records
only a version number, so **after rewriting a migration this branch has
already run**, drop and recreate every private database you used: each still
says it is at that version and keeps the old schema, and the failures look like
a bug in the code (`\d <table>` shows the old shape).

## Integration suite on a private database

```bash
make test-integration TEST_DATABASE_URL="postgres://uneasy:uneasy@localhost:5432/$DB?sslmode=disable"
```

While iterating, run one test: `make test-integration-run RUN=TestFoo PKG=./handler/...`
(`RUN` is a test name or regex, `PKG` a package; `PKG` defaults to every one) with the
same `TEST_DATABASE_URL`. Run the full suite once, at the end: a single test
doesn't catch what it breaks elsewhere (the `handler` package alone takes about five minutes).

## Browser specs, and anything else that needs a server

One command builds this worktree, serves it on a free port with a new private
database, runs the specs, then stops the server and drops the database:

```bash
make private-e2e SPEC="make_war.spec.ts seek.spec.ts"    # GREP='part of a title' narrows it
make private-e2e SPEC=all                                # every spec, failures again alone
make private-e2e HOLD=1                                  # just serve: run it in the background
```

- **To prove a browser test bites,** give the script itself to `make bite`
  (`make` would hide a failed build, and bite would count it as a catch):
  `TEST='python3 scripts/private_e2e.py --spec x.spec.ts'`.
- **`HOLD=1`** prints the address and the database, for `shot.mjs`, plandriver or a
  browser. Stop it with TaskStop, which also drops the database.
- **To keep a database** between runs (games your screenshots use), create it as
  above and pass it: `python3 scripts/private_e2e.py --db $DB --hold`.
- One run at a time in a worktree, since two would overwrite each other's build.

## Serving it by hand

Only for what that command can't do. `make build` builds the frontend and embeds
it in `./server`, so you need no Vite.

**Pick a random free port, never a fixed one.** Other sessions serve their
worktrees at the same time, from the same range (8100–8199; 8080 and 8090 are
the containers). Two sessions that copied one example port collided: one ran its
e2e specs against the other's server and database, and the other's integration
run failed ten tests. If the port is taken, `./server` logs "address already in
use" and exits, yet `curl` on that port still answers, from the other server.

```bash
python3 -c 'import random, socket
for p in random.sample(range(8100, 8200), 100):
    s = socket.socket()
    try:
        s.bind(("", p)); s.close(); print(p); break
    except OSError:
        pass'
```

A shell variable doesn't survive to your next command, so write the number it
prints into each command below in place of `<port>`. Run the server in the
background so it outlives the command:

```bash
make build
UNEASY_DEV=1 PORT=<port> \
  DATABASE_URL="postgres://uneasy:uneasy@localhost:5432/$DB?sslmode=disable" \
  ./server
```

**Check that the server on that port is yours** before trusting any result
from it. Its log must not say "address already in use", and the listener's
working directory must be your worktree:

```bash
lsof -p "$(lsof -nP -iTCP:<port> -sTCP:LISTEN -t)" | awk '$4=="cwd"{print $9}'
```

Then point every tool at it:

- **e2e:** `cd frontend && E2E_BASE_URL=http://localhost:<port> caffeinate -i npx playwright test [spec]`.
  `caffeinate -i` (built into macOS) keeps the Mac from idle-sleeping while the run lasts: a
  sleep mid-run times tests out, and one PR lost about six hours to it.
- **plandriver:** `go run ./cmd/plandriver setup <plan> -base http://localhost:<port>`
- **shot.mjs:** `node tests/shot.mjs --base http://localhost:<port> --game <id> --as <player>`

Every spec, helper and the Playwright config take their base URL from
`E2E_BASE_URL` (via `frontend/tests/e2e/baseUrl.ts`), defaulting to `:8090`. A new
spec must import `E2E` from there rather than writing a URL, or it will quietly
test `main` against a private server (`grep -rn 8090 frontend/tests` should
find only `baseUrl.ts`). It must import `test` from `./fixtures` too, not from
`@playwright/test`, or a page that shows the table's error-boundary fallback,
throws something uncaught or logs an unexpected `console.error` won't fail it
(a unit test enforces this; `docs/development/e2e-tests.md` has the rest). `shot.mjs`
also honours `E2E_BASE_URL`, but its fallback stays the dev server `:8080`;
`--base` overrides both.

Stop the server and drop the database when you finish. Stop it by the PID you
just checked, never by name: `pkill -f ./server` stops every session's server, so
`pkill` and `killall` are denied.
Never leave a server running on a port another session might pick.

## Reporting

Say exactly which checks ran against *your* code and which didn't — "e2e
passed" means nothing if it ran against `:8090`.
