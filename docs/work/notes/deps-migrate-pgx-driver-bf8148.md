# deps-migrate-pgx-driver

## What changed and why

- `db/migrate.go` now uses golang-migrate's `database/pgx/v5` adapter instead
  of `database/postgres` + a blank `lib/pq` import; migrate goes 4.19.1 →
  4.20.1. The app and the migration run now share one driver family (pgx).
- The adapter registers only `pgx5://`, so `RunMigrations` converts the URL
  through a new `migrateURL`: `postgres://` and `postgresql://` (production's
  spelling) become `pgx5://`, everything after the scheme byte for byte; an
  unknown scheme is an error that names the scheme and never the URL (it holds
  the password). The scheme is quoted only if the text before `://` matches
  RFC 3986 scheme characters; a key=value DSN gets a fixed message.
  `db/migrate_test.go` pins both spellings, a query string,
  `pgx5://` passed through, and the no-echo rule.
- **`lib/pq` is still in `go.mod`, as `// indirect`.** The brief expected it
  to leave. `go mod tidy` keeps it because migrate's `source/iofs` *test*
  imports migrate's `database/postgres` package (`go mod why -m
  github.com/lib/pq`). It is not in any package our build or tests load:
  `go list -deps -test ./...` finds no `lib/pq`, and the built server's
  `go version -m` lists no `lib/pq`. Nothing to do about it short of dropping
  migrate. `pgerrcode` is a new indirect requirement (the adapter uses it).

## How it was verified

All against this branch's code, on my own Postgres 17 container (port 5471,
the production major version), never `uneasy_test` or the owner's `db`. The
old comparison binary was built from `main` at 7e2a2712.

- `make check-fast`: passes.
- `make test-integration` on a fresh database through every migration (70
  files): see the PR for the result.
- **DSN tests bite:** returning `postgres://` instead of `pgx5://` fails all
  five cases. Formatting the whole URL into the error fails the no-echo test
  (`should not contain "hunter2"`), and so does dropping the scheme-grammar
  guard.
- **Multi-statement files.** In the adapter source, `Run` reads the whole
  file and `ExecContext`s it with no arguments (no `x-multi-statement` in our
  URL). pgx's `Conn.exec` forces the simple protocol when there are no
  arguments (`conn.go`), the same one-shot send lib/pq used, so several
  statements in one `Exec` work. Proven: the new build migrated an empty
  database through all 70 files, and `pg_dump --schema-only` of that database
  is identical to one migrated by `main`'s build (only the random `\restrict`
  token differs).
- **Already-migrated start.** Two databases at version 70: one built by
  `main`'s binary, one restored from a `pg_dump` of the dev database. Starting
  the new server on each left `schema_migrations` untouched: same `xmin` on
  the row before and after (a migration run rewrites it via TRUNCATE +
  INSERT), `70 | f`. The server logs "migrations applied" whether or not
  anything ran, so the log line is not evidence; the `xmin` is.
- **Dirty flag.** On a copy with `dirty = true`, `main`'s build and this
  branch both stop at start-up with the identical error
  `run migrations: db: run migrations: Dirty database version 70. Fix and
  force version.` and leave the row alone.
- **`postgresql://` scheme** (production's): the new server started on the
  dev copy through it.
- **Advisory lock.** Both adapters call `database.GenerateAdvisoryLockId(
  current_database(), current_schema(), "schema_migrations")` and then
  `pg_advisory_lock`. Throwaway probe (not committed): the old adapter held
  the lock (objid 952048226); the new adapter's `Lock()` blocked behind it and
  acquired it the moment the old one released, on the same objid. So an old
  and a new server starting together serialise.
- **`pgx/v5/stdlib` changes in 5.11–5.13.** The adapter imports
  `_ "github.com/jackc/pgx/v5/stdlib"` and opens `sql.Open("pgx/v5", …)`. The
  5.13 changelog's stdlib entries are column-metadata (`ColumnTypePrecisionScale`,
  numeric precision, varchar length); migrate never reads column metadata (it
  scans `version`/`dirty`, and runs our SQL). The retry change (5.13: a
  connection closed while *receiving* a response is no longer marked safe to
  retry) can only make a failed migration fail rather than run twice. The
  5.11 connection-string parser change and 5.12 `channel_binding` enforcement
  already applied to the app's own pool in #317, and migrate parses the URL
  with the same `pgconn.ParseConfig`, so a URL the app connects with, migrate connects with.

Not run: `docker compose up` (the dev containers mount the *main* checkout,
so they cannot run this branch; my real-binary runs on the private database
stand in for it). No e2e, no UI change. Nothing was run against a Neon
database or production's real `DATABASE_URL`.

## Behaviour changes to look at before merging

- None in what a normal start does. A `pool_*` URL parameter (pgxpool-only)
  makes migrate fail on both `main`'s build and this one ("unrecognized
  configuration parameter"), so the production URL cannot carry one today.
- Error messages from a failed migration differ in text (pgx's `PgError`
  instead of `pq.Error`), still with the line and column of the failing
  statement.

## Open questions for the owner

None.

## Noticed, not fixed

- `RunMigrations`'s "migrations applied" log line prints when nothing ran, so
  it cannot show whether a start migrated anything. Out of scope.
