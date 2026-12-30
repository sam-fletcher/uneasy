# End-to-end tests (Playwright)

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

**Specs run side by side** on your machine: two workers locally, one on
GitHub (`frontend/playwright.config.ts`), against one server and one database.
A new spec has to hold up beside any other:

- *Seed your own game,* and act only on it.
- *Account names are shared.* `alice`, `bob` and the rest sit at other specs'
  tables at the same time, so anything listed per account (the profile's
  tables, its badge) includes theirs. Assert on your own game's row, or make
  up fresh names (`profile_tables.spec.ts`).
- *The sign-in rate limit is one bucket for the whole run:* ten calls a minute
  per IP, of which `passkeys.spec.ts` and `join_link.spec.ts` use eight.
- *A busier machine widens every gap.* Before acting on a page, wait for
  something only the state you mean can show. A player waiting on someone
  else sees a copy of that player's screen, with the same cards and, names aside, the same words, and
  a press on a copy does nothing.
- *Let a page finish loading before the API moves the game on.* A request the
  page had out for the old state can then be refused, and the guard fails the
  test on the console line (`openTable` in `table_shell.spec.ts`).

**A page that breaks without the spec noticing fails its test.** A spec can
keep passing over a half-drawn table, so
[`fixtures.ts`](../../frontend/tests/e2e/fixtures.ts) listens to every page and
fails the test, naming the page and the stack, for any of three things:

- **The error boundary's fallback.** The table page's `<svelte:boundary>` logs
  what it catches as `[uneasy:boundary]`. A unit test requires every boundary
  to log through `logBoundaryError`, so a new one can't go unheard.
- **An exception nothing caught** (an event handler, an `$effect`, a promise
  nobody awaited). Always a failure; there is no allow-list for it.
- **A `console.error` nothing accounts for.** Chrome logs one for every
  4xx/5xx a page's own fetch gets, so look at what logged it first.

**A spec that causes a failed request declares it**, just before causing it,
whether it fakes the answer or provokes a real refusal:

```ts
import { test, expectFailedRequest } from './fixtures';

expectFailedRequest({ status: 409, path: /\/api\/accounts\/me$/ });
await save.click(); // the request that gets the 409
```

It covers only Chrome's "Failed to load resource" line, for that status and that
path, in that test, `times` times (default 1). `status: 'aborted'` is for
`route.abort()`. Never a boundary line, an uncaught exception or a
`console.error` the app wrote. A declared failure that never comes fails the
test, even after `deleteGame`. The path is matched against the URL's path alone
and must name one route: `/api/` to `$`, with only literal text, `\d+` for an id and
`(a|b)` for a choice of words; or one code chunk by its whole name
(`/_app/immutable/chunks/<hash>.js`). Anything else (an optional part, a wildcard)
is refused when declared.

- The method isn't matched: a GET and a PATCH on one path look the same.
- Overlapping declarations are used up in the order they were declared.
- An extra failure that arrives after the test ends isn't seen, so "`times`" means
  within the test.

**What a spec cannot declare** (a socket that cannot connect, a read the page
asks again on a timer) goes on
[`allowedConsoleErrors.ts`](../../frontend/tests/e2e/allowedConsoleErrors.ts),
with its spec, a pattern for the line and a reason. Keep it narrow: `make
check-fast` fails when the list passes five, names a spec that is gone, or
points at a finished tracker item.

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
- *Before `toHaveCount(0)` or `not.toBeVisible`, make sure it can fail.* Wait
  for something on *that* page when the spec was last waiting on another; to
  prove a thing went, see it there first; and check the locator can match at
  all. `getByRole` skips hidden elements, so inside a pane that is out of view
  it counts 0 whatever the pane holds (use `locator('button', { hasText })`
  there). A container that matches nothing passes the same way: no header
  inside the table page is a `banner` landmark. Wait on the reading page even
  when what the other did is a draft that is never sent: the check is there for
  the day it is.
- *Some things go at the tap, before any answer.* A button relabels itself "…"
  while its request is out, so the button *named* "Submit amendment" counts 0
  whatever the server says, and the chat clears its box and error line as it
  sends. Wait for what the answer draws (the form gone, the message listed),
  then check the rest.

**Opening a table: `visitTable(page, gameID)`, and `reloadTable(page)` to
reload it** (`helpers.ts`), never a plain `goto` or `reload`. A plain one returns
when the page has loaded, not when the table has drawn, and a check that
something is *absent* is true of a page that has drawn nothing yet, so it passes
for nothing. The helpers return once the player row is up, "Loading…" is gone and
none of the page's `/api` reads or `/_app/` loads (its own code, which a plan's
panel loads on demand) is in flight (checked across two frames, so a read a view
starts on mounting is waited out). They cannot see a read that
starts later than that, such as a timer's, or anything drawn from a socket
message: a check after one waits for that message itself. A spec that holds,
fails or slows a table's opening reads on purpose, pauses the page's clock
(`clock.install()` alone leaves the frames running, and is fine), or opens a
page that is not a table keeps `goto`, and the lint rule (`eslint.config.js`, unit-tested
in `src/lib/e2eRegexRule.test.ts`) makes it say why in its disable comment. The
rule also fails a `goto` whose address it cannot read (a variable, a call), since
that is how a table's address slips past. `table_drawn.spec.ts` holds each read
a table makes, phase by phase, and shows the helpers wait for it.

**Finding and pressing elements:**

- *Text by regex reads the raw DOM text,* line breaks included: write `\s+` for a
  space, or pass a string. That goes for `getByText`, `hasText`, `hasNotText`,
  `toHaveText`, `toContainText` and `getByLabel`. Lint fails a literal space in
  all six, in a regex literal or a `RegExp(...)` (with or without `new`, built
  from a string, template or concatenation, in an array or a ternary). It cannot
  see a pattern held in a variable, so write `\s+` there yourself.
- *A player chip is found by its exact name:* `getByRole('button', { name: 'dave',
  exact: true })`. Its retinue button's label also contains the name ("View
  dave's retinue…"), so `{ name: /dave/ }` matches two.
- *A click on a disabled button waits until the test times out.* A stepper's
  "More" button is disabled once its quota is full, so a mar of result 1 picks
  once.

**Rapid writes need latency to test.** A local request takes a few
milliseconds, so two writes in flight never overlap on your machine and a race
between them can't show. An e2e for overlapping writes delays the route
(`page.route` with a delay) and asserts the sequence of values the page goes
through, as `tone_coalescing.spec.ts` does.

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

**One Playwright run at a time per checkout,** or give the second its own
`--output <dir>`. Every run writes to `frontend/test-results/` and clears it
when it starts, so a second run deletes the first one's traces, and the first
then fails whichever test was in flight with `ENOENT … traces/resources/…`. A
lone ENOENT on a trace file is this, not a bug: run that spec again by itself.

**`make test-e2e` cannot validate a worktree branch.** Both `server-e2e` and
`frontend` bind-mount `.` — the *main* checkout — into the container, so they
serve whatever is in your primary working tree regardless of which worktree
you run the command from. Run it from a branch in `.claude/worktrees/` and you
will be testing `main`'s code against your branch's specs, which either passes
for the wrong reason or fails for one. The Go integration tests have no such
problem: they exercise the handlers in-process, so they do test your branch.

To run e2e against a worktree, use `make private-e2e SPEC=x.spec.ts`: it builds the
worktree and serves it with a database of its own while the specs run. Every spec and `playwright.config.ts` read
`E2E_BASE_URL` (default `http://localhost:8090`, set in
`frontend/tests/e2e/baseUrl.ts`). The details, and how to serve
it by hand, live in one place, the
`test-worktree` skill (`.claude/skills/test-worktree/SKILL.md`).

## Keeping it quick

Each half of the nightly run should finish in about 11 minutes. It
once grew from 12 to 24 minutes in three days of stability work and stopped
finishing, so look at the times when you add specs: each job's duration is on the
Actions tab (`gh run view <id>`), and each test's is printed at the end of its
line in the log.

- **One test per thing a player would notice.** Another width, delay or count is a
  second test only if it can fail by itself. Logic with no browser in it
  (which post is read, when a hand-off counts as a new step) is cheaper and
  clearer as a unit test.
- **A case that needs the board another test has just built** is added to that
  test, not given its own seed.
- **Time is moved, not slept** (below), and a held request is let go by the test
  once what it waits for has drawn, not after a fixed delay.
- **Raising a timeout or adding a third job is the last resort,** after the two
  above.

## The nightly run on GitHub Actions

CI (`ci.yml`) gates pull requests on `make check-fast`, the integration
suite and `make image-check`, run as parallel jobs (`lint`, `integration`,
`image`). A fourth job, `check`, passes only when they all did: it is the one status branch protection requires, so
a new CI job joins its `needs` list and the repository settings stay as they
are. CI does not run Playwright, so
[.github/workflows/e2e-nightly.yml](../../.github/workflows/e2e-nightly.yml) runs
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
answer, installs Chromium, then runs `npm run test:e2e` with `CI=true`. It does
this twice over, in two jobs that each take half the spec files (`--shard`), each
with its own server and database. Each half runs serially with **no retries**,
deliberately: for the first weeks the
point is to see how flaky it really is, and a retry would hide that.

**What a failure looks like.** The run goes red on the Actions tab. A
*scheduled* failure also opens one GitHub issue, "Nightly e2e run failed on
main", labelled `nightly-e2e`, with the run link, the commit, the step that
failed, the failing spec names and a compare link from the last passing
night. Later failures comment on that same issue rather than opening more,
and the first passing night closes it. Manual runs and the PR self-test never
open or close issues.

**Reading the artifacts.** On a failure the run page's *Artifacts* section
(kept 14 days) has `e2e-failure-1` or `e2e-failure-2`, for the half that failed,
containing:

- `frontend/test-results/<spec>/trace.zip`, one per failed spec. Unzip the
  artifact and, from `frontend/`, run `npx playwright show-trace <trace.zip>`
  to step through the page, the network calls and the console as the test saw
  them.
- `frontend/test-results/report.json`, Playwright's JSON report (the source of
  the spec names in the issue).
- `server.log`, the Go server's output for the whole run.

**Text is wider on the Linux runner.** It lays text out about 1.4px wider than
macOS, so a line with a few pixels to spare at 360px passes locally and wraps at
night. To check a tight line, run the Linux Playwright image whose tag matches
`@playwright/test` in `frontend/package.json` against your server through a
forwarder on the container's own `localhost`: `host.docker.internal` is not a
secure origin, so the passkey specs fail there.

**Reproducing it locally.** Check out the commit named in the issue in a
worktree and run just the failing spec with `make private-e2e SPEC=x.spec.ts`.
That is the same server, binary and browser the nightly used, minus the
runner. Put `CI=true` in front to get the same reporters. To run the same files as one
half (`1/2` or `2/2`), in the same order:

```bash
python3 scripts/private_e2e.py -- sh -c 'cd frontend && npx playwright test --shard=1/2'
```

**Running it by hand.** Actions tab → *e2e-nightly* → *Run workflow* (pick a
branch), or `gh workflow run e2e-nightly.yml --ref <branch>`. Editing the
workflow file in a PR also runs it once on that PR, as a self-test.

