---
title: "Integration suite: run the handler tests in parallel, one database per worker"
order: 55
---

After the reset fix, `handler` is still all of the integration suite's time:
about 93–151 s locally (five passing runs) for 1,238 tests, one after another, about 100 ms each
(roughly 35 ms of it seeding a game with `newTestGame`). Everything else in
`make test-integration` takes about 2 s together, so `-p 1` is not the
problem; the serial tests inside `handler` are.

Why they are serial: every test wipes and refills the one shared database, and
the harness's `harnessPool` is a package global. So `t.Parallel()` alone would
have tests deleting each other's games.

Options, each a restructure of the harness rather than a small fix:

- **A database per worker.** `TestMain` creates N databases (cloned from a
  migrated template with `CREATE DATABASE … TEMPLATE`, about 1 s each), and
  `openTestDB` hands each test the next free one. Only the test binary changes,
  and no test's own code does. The cost is a few lines of setup and N times the
  disk; CI's runner has 4 vCPUs, so perhaps 3–4x on the handler package at best (an estimate, not measured).
- **Split the package** across several `go test` invocations in CI, each with
  its own database (a matrix job). No Go change, but more CI jobs and time
  spent on setup in each.

Look first at the tests that use more than one connection on purpose (the
`*_races_*` and `Race_` tests, `openCountingPool`): they need a pool of their
own per database, and `plan_lifecycle_harness_test.go` swaps one in.

Decision for the owner: is a 3x faster suite worth owning a parallel test
harness? Two tests failing only when run together is a new kind of failure
for agents to debug. The reset fix alone took 351 s to 125 s, so this one is
for if 2 minutes is still too slow.
