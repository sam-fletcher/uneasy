# prologue-clean-routes — hand-over note

Branch `claude/prologue-clean-routes-4a658c`, stacked on `claude/prologue-rounds` (#414).
Built from the cleanup brief for the Prologue redesign. No item file in `docs/work/next/` to delete;
one new item added (`held-route-cases.md`).

## What changed and why

**The problem.** The server's routes lived in `cmd/server/main.go` (package main, so no test could import
them). About 30 test files built their own `chi.NewRouter()` and hand-mounted the routes they drove. A route
missing from one harness answered 404, which read as a failed rollback and pointed away from the cause (two
retros). And nothing made a new `inTx` route join the held-broadcast table, so a route could announce before its
commit with no test failing.

**`handler.Mount`** (`handler/routes.go`). The `/api` route table moved out of `setupRouter` unchanged, as
`Mount(r chi.Router, cfg RouteConfig)`. `cmd/server/main.go` builds the config (credential limiter, request
timeout, gzip level, the dev flag, the dev-only query trace) and calls it. Everything optional in `RouteConfig`
has the zero value a test wants, so a test needs only `Store` and `Manager`. The outer middleware (request id,
client IP, loggers, recoverer, security headers), `/healthz`, `/debug` and the frontend stay in `main.go`.
The dev routes stay behind `UNEASY_DEV=1`; `main` decides and logs, and passes `DevRoutes`.

**Proof the deploy is unchanged.** `cmd/server/route_table_test.go` walks the live router with `chi.Walk` and
compares each route's method, path and middleware chain with `cmd/server/testdata/routes_prod.txt` and
`routes_dev.txt` (the `UNEASY_DEV=1` shape). Those lists were captured from `setupRouter` in the first commit,
before anything moved, and the move commit does not touch them. Closure names carry a compiler-chosen suffix
(`.func1` or `.1`, depending on inlining), so the test drops the suffix; I applied the same rule to the captured
text rather than recapturing it. A deliberate route change regenerates the lists with
`go test ./cmd/server -run TestRouteTable -update-routes`.

**Tests mount the real routes.** `mountedRouter(store, manager)` (and `mountedDevRouter`, which adds `/api/dev/*`)
in `handler/integration_harness_test.go`. Moved onto it: `planLifecycle` (about 600 call sites, and the
held-broadcast table), every Prologue harness, and 21 other files. Left alone, each with a reason: the feedback
test (hands the handlers its own notifier; commented), and three `cmd/server` tests that exercise one middleware or
the static-file route.

**Prologue helpers in one file.** `handler/prologue_helpers_test.go` holds `postJSON`, `sendJSON`,
`sessionCookie`, `getAs`, `seedNPlayers` and the four route-path helpers; the copies, and `claimRouter`,
`roundsRouter`, `closingRouter` and `declareRouter`, are gone.

**The held-route guard** (`handler/held_routes_guard_test.go`, no integration tag, so `make check-fast` runs it).
It parses the package and finds every function that opens a held transaction (`inTx`, or `InTx` with a
`*PlanDeps` callback; `db.Store.InTx` carries no Manager and is out of scope). Each must be in
`heldSiteCovered` (naming the table cases that drive it), in `heldSiteExempt` (with a reason), or on
`heldSiteNotYetCovered`. The unit is the function that contains the call, not the route. Two wrappers open a
transaction for their callers, `hfRunLocked` and `commitStepFive`, so `heldWrappers` makes each caller a site of its
own (one level deep). Stale entries fail too, and the legacy list is pinned with `assert.Equal` against
`heldSiteNotYetCoveredCount`, so it can only shrink: a line removed means the constant goes down, a line added fails. The integration side of the table checks the other half: a case must pass
through each site it claims (found on the stack of the forced rollback), so a case that stops exercising its
transaction fails.

**A clear 404.** `requireMounted` fails with "route not mounted: POST /path is not in the router the harness
serves" before the first request of a held case, and from `planLifecycle.post`/`get`.

## How it was verified

- `make check-fast`: passes.
- `make test-integration` on a private database (`uneasy_claude_prologue_clean_routes_4a658c`), every package:
  passes (handler 119 s).
- `make bite`, three ways, each failing only on the broken file: renaming one `heldSiteCovered` key (the guard
  names the uncovered site and the stale entry); deleting `ChoosePrologue`'s route from `Mount` (the held case
  fails with "route not mounted"); deleting `closing-ready`'s route from `Mount` (the route-list test fails for
  both the prod and dev lists). A fourth: crediting `join-war` with `mwPayBattleCostHandler` fails with "the forced
  rollback did not pass through" it.
- Not run: the e2e suite (no change to routes, payloads or the UI), and no server was started.

## Behaviour changes to look at before merging

None in the deployed server: same routes, paths and middleware order, proved by the route-list test.

In tests, one thing changed on purpose. `planLifecycle` now runs the plan-change announcer after plan routes, as
production does, so a committed plan request's frames end with `plan.updated`, and some **rolled-back** plan
requests (six of the eight plan cases) also send `plan.updated` and `row_state.changed`: a note was left on the
request before the transaction failed, and the announcer flushes at the end whatever happened. Both carry no plan
data and make clients refetch. On a rollback the table accepts either no frames or exactly those two, in that
order, so a stray `row_state.changed` from the handler still fails; on a commit it sets aside `plan.updated` and
compares every other frame exactly as before. The four non-plan held cases (the Prologue claims and the marginalia add) and every other
test in the handler package needed no change.

## Open questions for the owner

None.

## Noticed, not fixed

- **A failed plan request still tells every client to refetch.** `plan_announce.go` flushes its notes whether the
  request committed or not, so a request refused or rolled back sends `plan.updated` and `row_state.changed`.
  Harmless (no data, one extra GET each), but it is an announcement of something that did not happen. Left alone:
  behaviour change, outside this piece.
- **34 transactional sites have no held-table case** (`heldSiteNotYetCovered`): Host Festivity, Propose Decree and
  Duel, the Shake-Up, the Prologue's closing, hearts and done routes, create and join table, Prepare Plan, Pass
  Focus, Refresh Assets and more. The reason for each is the same: they predate the guard. Tracker item
  `docs/work/next/held-route-cases.md`. The list only shrinks (a test pins its size).
- **Prologue test helpers still scattered**, file-local rather than in `prologue_helpers_test.go`:
  `seedPrologueGame` (query_budget), `parkAtRankingStep` and `dealCard` (auto_done), `moveGameToClosing` (closing),
  `declareReq` (declare_race). The shared ones moved; these are used by one file each, or close to it.
- A wrapper called through another helper is not seen by the guard (`heldWrappers` is one level deep).
- `autoResolveAfterRankingEntry` and `enterPrologueRanking` are exempt because only tests and tools call them; if
  that is no longer true, they need a case.
