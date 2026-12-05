---
title: "golang-migrate 4.20.1 with its pgx driver, and drop lib/pq"
order: 55
after: next/deps-go-modules.md
---

`go.mod` carries two Postgres drivers. `github.com/lib/pq` is imported only in
`db/migrate.go`, blank, as the driver under migrate's `database/postgres`
adapter (`go mod why -m github.com/lib/pq` confirms). The app itself runs on
pgx. golang-migrate v4.20.1 (no breaking changes since our v4.19.1) has a
`database/pgx/v5` adapter in the same module, so lib/pq can go.

- In `db/migrate.go`, swap the `database/postgres` and `lib/pq` imports for
  `github.com/golang-migrate/migrate/v4/database/pgx/v5`. It registers the
  `pgx5://` scheme: convert the DSN's scheme, or check whether it accepts
  `postgres://` as is.
- `go mod tidy` should then drop lib/pq.
- Migrate's pgx driver runs through pgx's `database/sql` adapter
  (`pgx/v5/stdlib`), the one place pgx 5.11–5.13 changed behaviour (numeric
  and varchar metadata, retrying after a closed-connection error). The app
  itself still uses `pgxpool`, so only the migration run is exposed. Check
  that driver's code to confirm it goes through `stdlib`.
- The version table is still `schema_migrations`, but **check the adapter
  reads the existing table and dirty flag** on a database that already has
  every migration applied. Migrations run on every server start, in
  production too, so this is the risky part.

Verify: `make check-fast`; `make test-integration` (it migrates a fresh
database); a private database restored from a dev copy with all migrations
applied, started on the new code, must log no migration; `docker compose up`
once. Medium risk: a Sonnet-level brief.
