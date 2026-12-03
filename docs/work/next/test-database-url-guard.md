---
title: "make test-integration: refuse a database URL that isn't a test database"
order: 74
---

On 2026-12-02 a work session ran `make test-integration` with an empty shell variable as its
`TEST_DATABASE_URL` override. A URL with no database name connects to the database named after the user,
`uneasy`, which is the dev database. Only `ops`'s heartbeat test ran before it was noticed (it resets one
`ops_backup_status` row), and games and players were intact. But the integration suite TRUNCATEs its
database, so the next miss could wipe dev data. Full wipes are for the owner alone.

**The task:** `test-integration` and `test-integration-run` (in the `Makefile`) refuse to run when
`TEST_DATABASE_URL` is empty, has no database name, or names the dev database `uneasy`, with a one-line
reason. Private worktree databases (`uneasy_claude_*`) and `uneasy_test` still pass. Add the check as a
small shell guard in the Makefile, or a script the targets call, with a hook-style test beside the other
tooling tests that `make check-fast` runs.

**Model:** Haiku.
