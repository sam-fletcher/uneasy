---
title: "Run Postgres 17 in dev and CI, to match production"
order: 48
after: next/deps-actions-and-small-linters.md
---

Production (Neon) is on Postgres 17 (owner, from the Neon dashboard,
2026-12-05). Dev and CI run `postgres:16-alpine`, so tests run against an
older server than the one players use. Move them to `postgres:17-alpine`:

- `docker-compose.yml:4`
- the service containers in `.github/workflows/ci.yml:27` and
  `.github/workflows/e2e-nightly.yml:58`
- the docs that describe 16 as the dev server:
  - the restore quirk in `docs/OPERATIONS.md:8-10`, which goes away once dev
    is on 17
  - the comment at `.github/workflows/db-backup.yml:49-50`, which says the
    compose stack runs 16

The backup workflow's own client is already 17.

This waits for the Actions item because both edit the same workflow files.

**Local catch:** Postgres 17 won't start on a data directory written by 16. The
compose `db` volume must be dumped and restored, or recreated. Database wipes
in this project are done by the owner, by hand, never by an agent: the PR says
exactly what to run, and the owner runs it. Don't script a wipe.

Not in scope: moving production past 17. On Neon that is a new project plus
dump and restore, with downtime. Nothing needs it now (17 is supported to
2029-11).

Verify: CI green on 17; `make test-integration` against a 17 container; the
nightly e2e on its self-test run.
