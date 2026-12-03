# makefile-test-guards-632540

Two tracker items in one PR, because both edit the integration targets in the `Makefile`:
`test-database-url-guard` and `integration-timeout` (both deleted here).

## What changed and why

- **The guard** (`scripts/check_test_database_url.py`). `test-integration` and `test-integration-run` call it
  before `go test`. It refuses when `TEST_DATABASE_URL` is empty, names no database, or names the dev database
  `uneasy`, and prints one line saying which, without echoing the URL (it carries the password). It reads the
  variable from the environment, not argv, so the password stays out of `ps`. A URI's database is taken from
  its path and from `?dbname=` (libpq lets the query override the path, so either one naming `uneasy` refuses);
  a keyword string (`host=... dbname=...`) is read from its `dbname=` entry. Names are compared
  case-insensitively, and percent-escapes are decoded, so `%75neasy` is `uneasy`.
- **Its test** (`scripts/test_check_test_database_url.py`), run by `make test-tooling`, which `make check-fast`
  runs. It starts the script in a child process the way the Makefile does and covers empty, unset, whitespace,
  no database name, `uneasy` (in the path, by query, keyword form, upper case, escaped), and `uneasy_test` and
  private names (`uneasy_claude_*`, `uneasy_anything`) passing.
- **The timeout.** Both targets pass `-timeout 30m` to `go test`. The comment above the targets says why. The
  `handler` package takes about nine minutes; go test's default is ten.

## Not in this change, on purpose

- **The guard refuses the three named cases and nothing else.** A database called `postgres`, or any name
  that is neither `uneasy` nor a test name, still passes. The item asked for the three refusals; a
  whitelist of `uneasy_test` / `uneasy_*` would also refuse some valid names and was left out.
- **CI's job timeout.** `.github/workflows/ci.yml` gives the whole `check` job `timeout-minutes: 30`. That job
  runs the lint install, the frontend build, `make check-fast` and then `make test-integration`. The handler's
  nine minutes sit inside that budget with room for the rest, so the job still fits. But `-timeout 30m` equals
  the job's 30 minutes, so in CI the job limit is the one that fires first, and go test's limit would only
  show as a Go timeout message if the job had more time than that. Unchanged. If the job grows, raise its
  `timeout-minutes` above 30 so the Go timeout, not the runner's kill, ends a hung run.
- **`make` echoes the recipe**, so a refused or run `make test-integration` prints the full
  `TEST_DATABASE_URL` with its password. That was already true of the `go test` line and is untouched here.

## How it was verified

- `make check-fast`: exit 0. `test-tooling` ran both suites (39 pr-precheck tests, 11 guard tests), and the
  tracker check passed after the two item files were deleted.
- The new test fails without the guard: with `refusal()` replaced by `return ""`, seven of the eleven cases
  fail (empty, whitespace, unset, no database name, `uneasy` in every form, keyword form). Restored; all pass.
- Against a private database, `uneasy_claude_makefile_test_guards_632540` (created in the `uneasy-db-1`
  container, dropped afterwards): `make test-integration-run RUN=TestBackupStatus_RoundTrip PKG=./ops/...`
  passed. The guard refused, before any test, both `TEST_DATABASE_URL=` (empty) and the dev `uneasy` URL, and
  no `go test` ran for either.
- The full integration suite was not run, as the brief asked. The dev database was never pointed at.
