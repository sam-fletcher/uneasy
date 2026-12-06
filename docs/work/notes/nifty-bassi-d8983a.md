# Integration suite speed: where the time goes, and the reset fix

Tracker item: none (investigation brief from the dependency sweep).
Branch `claude/nifty-bassi-d8983a`.

## What changed and why

**One change: `truncateAll` in `handler/integration_harness_test.go` DELETEs
instead of TRUNCATEs.** Each test starts with a reset of the whole database.
That reset was `TRUNCATE` of all ~60 tables `RESTART IDENTITY CASCADE`, which
swaps in a fresh file for every table, index and TOAST relation and syncs them
at commit. It cost **130–270 ms a test** on the dev container; the DELETEs
cost **about 3 ms**. With 1,238 tests in `handler` it was the whole
floor of the suite: 176 ms × 1,238 ≈ 218 s of the 351 s run.

The new reset is one round trip: `BEGIN; SET LOCAL session_replication_role =
replica; DELETE FROM …` (each table, any order, since foreign keys are off) `;
SELECT setval(seq, 1, false)` (what RESTART IDENTITY did) `; COMMIT`. Setting
that parameter needs a superuser, which the dev and CI roles are. A role that
isn't one fails every test with a message saying so; there is no fallback to
TRUNCATE, because it would cost a failed attempt and a discarded connection
before each of 1,238 tests and nothing here could exercise it.

Also, **`createPlanOnRow` now gives each plan the next `row_order` on its
row** (it wrote `0` for every plan). See "Behaviour changes".

New test `TestTruncateAll_EmptiesTheTablesAndRestartsTheSequences` pins
the two things RESTART IDENTITY gave. `docs/DEVELOPMENT.md` line about
TRUNCATE updated.

Not changed: bcrypt cost, `-p 1`, Postgres settings, CI. See the answers below.

## The answers to the brief's questions

### 1. The CI times

The 48 successful full runs of `ci.yml` of 2026-12-06 (53 successes, minus 5
docs-only runs that skip the suite; `gh run view --json jobs`, step durations):

- `make test-integration` ranges **211 s to 585 s**, median 442 s. It's not
  clearly two modes: 7 runs took 211–231 s, then a spread from 300 to 585 s.
- **Every second of the swing is the `handler` package.** In the log of a fast
  run (`47613709695`) `handler` took 207 s; in a slow one (`47706412543`), 532 s.
  The other seven packages take about 2 s together in both. So it isn't the Go
  build cache or module cache (compiling is a second or two of the step, in
  both), and `-p 1` costs nothing: the packages that share the database
  finish in 2 s, so running them in parallel would save 2 s.
- It isn't Postgres start-up: "Initialize containers" is 9–14 s in every run,
  and a step before this one.
- The runner image is the same in both (`ubuntu-26.04` 20261129.15.1).
- The same runner is slow at everything: `make check-fast` took 55–94 s in the
  7 fast runs and a median 115 s in the others (correlation with the
  integration time 0.49). The 7 fast runs all started between 02:59 and 06:17
  UTC; all 18 runs since 15:57 UTC took 342 s or more.

My reading, not provable from logs: the runners' disk and CPU speed varies
with the host's load, and the handler suite was dominated by file creation and
syncing, which is what a TRUNCATE of 60 tables is, so it swung hardest. The
local numbers back this: the same suite on the same machine took **315 s**
with Postgres at its defaults and **187 s** with `fsync=off`. I can't see the
runner's disk. The check is the sampling after merge, below.

### 2. Where `handler`'s time goes

`go test -tags=integration -json ./handler/` on a private database, before the
fix (dev container, 10 CPUs): **351 s**, 1,238 top-level tests, one after another
(the sum of the tests' own times equals the package's, 350.6 s). Median test
0.20 s; 998 tests under 0.5 s, 214 s together. The 20 slowest, from the
`-json` output of that run, with the same tests in the first passing run after
the fix (115.6 s package):

| # | Test | Before (s) | After (s) |
|---|---|---|---|
| 1 | `TestFinaleTerminalAdvance_ConcurrentRunsPostTheRowCompleteLineOnce` | 7.3 | 1.9 |
| 2 | `TestTransactionsAnnounceOnlyThroughAHeldManager` | 6.4 | 7.2 |
| 3 | `TestMakeChoice_NoRoll_AllPlans` | 4.9 | 0.9 |
| 4 | `TestEndingVote_TwoFinalVotesAtOnceAdvanceTheRowOnce` | 4.4 | 1.2 |
| 5 | `TestHostFestivity_Race_HostClaimsACenteredPeerTwice` | 3.3 | 0.8 |
| 6 | `TestHostFestivity_Race_GuestRollWhileHostTakesMake` | 3.1 | 0.7 |
| 7 | `TestHostFestivity_Race_GuestRollWhileAnotherOptsOut` | 2.8 | 0.7 |
| 8 | `TestTransactionGuardRefusesEachShape` | 2.8 | 2.9 |
| 9 | `TestHeldRoutes_RollbackSendsNothingAndCommitSendsInOrder` | 2.6 | 0.9 |
| 10 | `TestDelayReveal_TwoFacesAtOnce_PlanLandsOnce` | 2.6 | 0.8 |
| 11 | `TestHostFestivity_Race_TwoGuestsRollAtOnce` | 2.5 | 0.8 |
| 12 | `TestShakeUpRound_OnePlayerPicksTwiceTogether` | 2.5 | 0.3 |
| 13 | `TestHostFestivity_Race_GuestInsistsWhileHostTakesMake` | 2.4 | 0.9 |
| 14 | `TestHostFestivity_Race_HostSpendsOneMakeTwice` | 2.4 | 0.7 |
| 15 | `TestHostFestivity_Race_ChallengeAcceptedTwice` | 2.2 | 0.8 |
| 16 | `TestHostFestivity_Race_GuestOptOutWhileHostTakesMake` | 2.2 | 0.7 |
| 17 | `TestHostFestivity_Race_SameGuestOptsOutTwice` | 2.1 | 0.7 |
| 18 | `TestDelayReveal_SameSeatTwiceAtOnce_OneFace` | 2.1 | 0.6 |
| 19 | `TestHostFestivity_Race_TwoGuestsOptOutAtOnce` | 2.1 | 0.7 |
| 20 | `TestHostFestivity_Race_EndEventWhileLastGuestOptsOut` | 2.0 | 0.7 |

The 20 together: 62.7 s of 350.6 s before, 25.0 s of 115.4 s after.

Eighteen are concurrency or multi-round tests (`…Race_…`, `…AtOnce…`,
`…AllPlans`), which reset the database or seed games several times in a loop,
so the reset was most of their time too (7.3 s to 1.9 s, 4.9 s to 0.9 s).
The other two (#2 and #8) are static guards that type-check the whole package
and never touch the database: 6–7 s and 3 s before and after, and they run in
`make check-fast` too. No single test is the lever.

The per-test floor, measured in a probe test (20 repeats): `truncateAll`
**176 ms**, `newTestGame(3)` 35 ms. The slowest tests are the concurrency ones
(table above; 62.7 s of 350.6 s together).

| What | Where it is | Verdict |
|---|---|---|
| Per-test reset (TRUNCATE) | 176 ms × 1,238 ≈ 218 s | **fixed here** |
| Seeding a game | 35 ms a test | next, behind parallelism |
| bcrypt | `DefaultCost` only in register, password change and reset; `gametest` already uses `MinCost`. All 39 tests that touch accounts, passwords, sessions or resets total **1.6 s** of 125 | **not worth it**: ≤ 1.3 s, and a test-only cost knob in the handlers |
| Real sleeps | one `time.Sleep(10ms)` in `handler/*_test.go` | none |
| Migrations | once per run (`harnessOnce`) | none |
| WebSocket dial/teardown | no per-test dial in the hot tests | not seen in the profile |

### 3. The levers, measured

Local, `handler` package, pre-built test binaries, throwaway Postgres 16
containers (same image as CI), nothing else running:

| | Postgres defaults | `fsync=off`, `synchronous_commit=off`, `full_page_writes=off` |
|---|---|---|
| TRUNCATE reset (before) | 315 s | 187 s |
| DELETE reset (this PR) | 132 s | 96 s |

On the dev container (also defaults), before **351 s**, after **93–151 s**
(five passing runs: 115.6, 118.4, 125.1, 151.2 and 93.5 s; the spread is other
work on the machine; the sixth run, 125.7 s, is the one that hit the
row-order failure below). That is about **2.3–3.8x** (an estimate from those runs) on the handler
package, and the whole of `make test-integration`.

- **Template database cloned per test:** not needed. It would replace a 130+ ms
  reset by a `CREATE DATABASE … TEMPLATE`, which I estimate at 100 ms or more
  (not measured); the DELETE reset costs 3 ms.
- **`fsync=off` on CI:** a further 27% locally. Item
  `next/ci-postgres-fsync-off.md`.
- **`t.Parallel()` with a database per worker:** the next big lever, a harness
  restructure. Item `next/integration-parallel-handler-tests.md`.
- **Caching in CI:** nothing to gain: setup, module download and compile are not in
  the integration step's time.

**To re-sample CI after this merges** (the check that the fix is what it says):

```bash
gh run list --workflow ci.yml --limit 60 --json databaseId,conclusion,createdAt \
  | python3 -c 'import json,sys; [print(r["databaseId"]) for r in json.load(sys.stdin) if r["conclusion"]=="success"]' \
  | while read id; do gh run view $id --json jobs --jq '.jobs[] | select(.name=="integration" or .name=="check") | .steps[] | select(.name=="Run make test-integration") | [(.startedAt),(.completedAt)] | @tsv'; done
```

## How it was verified

Against this branch's code, on the private database
`uneasy_claude_nifty_bassi_d8983a` (never `uneasy_test`):

- `make check-fast`: passed (exit 0).
- `make test-integration`: passed, every package; `handler` 93.5 s.
- After the `createPlanOnRow` fix, the handler package five more times (four
  from one script and the `make test-integration` run), all passing, and once
  with a `VACUUM plans` after each reset to shake out any other test that
  depends on insertion order: it passed too.
- The new test bites: with `setval` taken out it fails on the second game's id
  (expected 1, got 2); with `plans` left out of the DELETEs it fails on "plans
  is empty after the reset".
- Timing matrix above: both test binaries built from this branch's code and
  from `HEAD` before the change, run against throwaway containers.

Not run: nothing in the UI changed, so no e2e or screenshots. CI's own timing can only be seen once
this merges.

## Behaviour changes to look at before merging

- **The reset leaves dead rows.** DELETE doesn't shrink the tables like
  TRUNCATE did; autovacuum cleans them in between. Nothing reads physical
  order on purpose, but a query without a full `ORDER BY` can return rows in a
  different order than it did on a fresh table. One test did exactly that:
  `TestMakeDemandsNarration_AReAimedDemandNarratesNext` failed once in the
  first full run ("this plan is not the next one to resolve"). It creates a
  second plan with `createPlanOnRow` on a row where the demand already sat at
  `row_order` 0, so the two tied, and the next-plan query broke the tie by
  whichever row came back first. Fixed in the helper, so a plan goes after the
  ones already on its row. I could not make the old helper fail on demand, so
  this one is the cause by reading, not by reproduction.
- **A second one, found by CI:** `TestSpreadRumors_Mar_CounterRumorRowIsAboutTheMainCharacterAndSourcedToItsAuthor`
  failed in run 47714542428 with a duplicate key on `assets_one_main_character_idx`.
  It swapped the main character with one `UPDATE assets SET is_main_character
  = (id = $2) WHERE owner_id = $1`. A unique index is checked row by row, so
  the statement fails whenever it visits the new main character's row before
  the old one's, and that depends on where Postgres put the rows. This one is
  **reproduced**: with an `UPDATE assets SET name = name` on the old main
  character first (which moves its row to a later slot), the old test fails
  with exactly that error, and the fixed test passes in the same setup. The
  test now clears the flag and then sets it, the order the product code uses
  (`ClearMainCharacter`, then `SetMainCharacter`); I found no other
  single-statement swap in Go or SQL (`git grep 'is_main_character\s*='`).
- **What I ran to look for others:** the handler package with `-count=3` on a
  private database (323 s, all three passes green); earlier, five full runs,
  and one full run with a `VACUUM` of every table after each reset. The
  `VACUUM` run did **not** catch the main-character failure, so a clean run
  of either kind is weak evidence: they only prove no *other* test failed
  under the orders they happened to produce. The `truncateAll` comment now says
  tests must not rely on physical row order.
- **A superuser is now required**, which the dev and CI roles are.

## Open questions for the owner

- Whether to take `next/ci-postgres-fsync-off.md` and
  `next/integration-parallel-handler-tests.md`, after seeing CI's own numbers.

## Noticed, not fixed

- The docs still say "TRUNCATE" in `CLAUDE.md`, `.claude/skills/test-worktree/SKILL.md`,
  the Makefile comment and `scripts/check_test_database_url.py`; there it means
  "wipes the database", which is still true, so I left it.
- `docs/DEVELOPMENT.md:586` has a manual `TRUNCATE accounts, games …` psql
  one-liner for dev; unrelated.
- `TestTransactionsAnnounceOnlyThroughAHeldManager` and `TestTransactionGuardRefusesEachShape`
  (`handler/broadcast_after_commit_test.go`) type-check the package from
  source on every run, 10 s together in both integration and unit runs. A cache
  or a narrower package set would save that; not touched here.
- Handler tests that use one connection pool per database (`openCountingPool`)
  are the ones a parallel harness will need to handle first.
