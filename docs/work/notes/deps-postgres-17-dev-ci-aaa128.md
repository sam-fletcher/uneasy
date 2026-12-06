# Postgres 17 in dev and CI

Tracker item: `deps-postgres-17-dev-ci` (deleted). Next in the chain:
`lint-squawk-new-migrations`.

## What changed and why

Production (Neon) runs Postgres 17, but dev (docker compose) and CI ran
`postgres:16-alpine`, so tests ran against an older server than players use.
All three service images now use `postgres:17-alpine`:

- `docker-compose.yml` (`db` service)
- `.github/workflows/ci.yml` (integration job service)
- `.github/workflows/e2e-nightly.yml` (the item said `:58`; the line is now `:57`)

Docs that described 16 as the dev server:

- `docs/OPERATIONS.md`: removed the "one known quirk" note about a Postgres 17
  dump's `SET transaction_timeout` line erroring on the 16 dev container. Replaced
  with one sentence: dev runs the same Postgres major as production, so a dump
  restores into the local container with no version mismatch.
- `.github/workflows/db-backup.yml`: comment only. It said the compose stack
  runs 16; it now says the compose stack and Neon both run 17. Nothing else in
  that workflow changed.

A repo-wide grep for `postgres 16`, `pg16`, `16-alpine` and `pg_dumpall`
found no other current references. Older hand-over notes under `docs/work/notes/`
still say 16; they are history and were left alone.

## How it was verified

- `make check-fast`: passed against this branch (rebased on `main` at
  7e2a2712). That includes actionlint and zizmor (`--offline`) over
  `.github/workflows`, which passed on the three edited workflows.
- `make test-integration` against a private `postgres:17-alpine` container
  (`uneasy-pg17-deps-aaa128`, `localhost:5442`, database `uneasy_pg17_test`,
  server reports PostgreSQL 17.12). Exit 0; every package reported `ok`. The
  owner's `uneasy-db-1` container and `uneasy_test` were not touched. The
  container was started for this run only and is stopped at the end of the
  session.
- Not run in this session: `make test-e2e` (against `:8090`, which serves
  `main`, not this branch; a worktree server was not started). The e2e specs
  and the nightly self-test run in CI on the PR instead.
- No new test: this change swaps a service image and edits comments and one
  docs paragraph, so there is no behaviour a test could be made to fail on.

## Behaviour changes to look at before merging

- **The owner's dev database must be migrated by hand.** Postgres 17 will not
  start on the 16 data directory in the `db` volume (`uneasy_postgres_data` in
  the main checkout). The PR's "For the owner" section gives two options:
  dump and restore (keeps dev data) or recreate and reseed. Nothing in this
  branch runs either of them.
- Until the owner does that, `docker compose up` on a checkout of this branch
  fails for the `db` service. CI is unaffected: it starts a fresh 17 container
  on every run.
- `docs/OPERATIONS.md`: the restore-quirk sentence is gone. The restore
  commands themselves are unchanged.

## Open questions for the owner

- None blocking. Option (a) or (b) for the local volume is the owner's choice.

## Noticed, not fixed

- Service images are pinned by tag (`postgres:17-alpine`), not by digest. The
  Actions item pinned actions by SHA, not Docker images. zizmor v1.33.1 did not
  flag the tag, so this is left as is.
- `docs/work/notes/focused-kepler-c68757.md` and
  `docs/work/notes/nightly-e2e-workflow-150562.md` mention `postgres:16-alpine`
  as history. Left alone; hand-over notes are not edited after the fact.
