# Drop war_participants.entry_payment_complete

Branch `claude/drop-entry-payment-complete-ea865e`. Tracker item: `docs/work/next/drop-entry-payment-complete.md` (deleted here).

## What changed and why

- **Migration 063** (`db/migrations/063_drop_entry_payment_complete.{up,down}.sql`): the up drops the column. The down re-adds it exactly as migration 016 defined it (`BOOLEAN NOT NULL DEFAULT TRUE`), so every row reads `TRUE`, which is the state migration 062 left behind. Migrations 016 and 062 are untouched.
- **sqlc regenerated** (`db/gen/models.go`, `db/gen/wars.sql.go`). The queries use `SELECT *`, so sqlc drops the field from `WarParticipant` and from the scan lists. No edits to `db/queries/*.sql` were needed. Nothing outside generated code and migrations named the column.
- **Test removed:** `TestMigration062_PendingJoiners` in `handler/plan_make_war_join_safety_integration_test.go`. It wrote the dropped column and replayed 062's SQL, so it could not run after this migration. Its `os` import went with it. The file header comment no longer lists it. The other tests in the file are unchanged. The tracker item said "two tests"; only this one existed.
- **Tracker:** `docs/work/next/drop-entry-payment-complete.md` deleted.

## How it was verified

Against this worktree's code:

- `make check-fast`: passed (exit 0). Go unit, svelte-check (0 errors), Vitest (2904 passed), hook tests, tracker check.
- `make build`: passed.
- `make test-integration` against the private database `uneasy_claude_drop_entry_payment_complete_ea865e` (created and dropped through `uneasy-db-1`, never `uneasy_test`): all packages `ok`, exit 0. This run applied 063 from scratch with the other migrations.
- **Down/up on the private database**, as SQL through `psql -v ON_ERROR_STOP=1`. The repo has no migrate CLI, so this is the runner's SQL, not golang-migrate's own runner.
  - After up: the column is absent.
  - Ran the down file: the column came back as `boolean NOT NULL DEFAULT true`. Three existing rows, all `TRUE`.
  - Ran the up file again: the column is absent.

Not run: `make test-e2e` and any browser check. This change has no UI, so there are no screenshots. The e2e suite was not run against this worktree.

A check that the removed test still bites is not applicable: no test was added.

## Behaviour changes to look at before merging

- **Deploy window (the one-way door).** Migrations apply at server start, so the new container drops the column when it boots. The old container is still serving during the Railway swap, and its generated code names the column explicitly. On `main`, three queries do:
  - `GetWarParticipant`
  - `ListWarParticipants`
  - `ListActiveWarParticipants`

  Once the column is gone, any request the old container handles that runs one of these queries fails with "column does not exist". The callers are the Make War plan flow (`handler/plan_make_war.go`, `plan_make_war_costs.go`, `plan_make_war_join.go`, `plan_make_war_peace.go`) and the war read endpoint (`handler/wars.go`). The failure lasts only as long as the overlap. Merge at a quiet moment, with no war in an active join or cost step.
- **Revert.** Migration 062 stopped using the column and went live 2026-11-30, so reverting the code past 062 is no longer expected. Reverting only this PR is also a problem. The down migration does not run automatically on a code revert, so the reverted binary would meet a database without the column until someone runs the down file by hand.

## Open questions for the owner

None.

## Noticed, not fixed

- `docs/work/notes/war-join-in-cost-step-417eb5.md` (another session's note) still reads "Dropping them would undo breaks", line 50. Left alone as instructed; the drop is now in this PR.
