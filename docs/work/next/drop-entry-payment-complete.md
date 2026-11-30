---
title: "Drop war_participants.entry_payment_complete, unused since the join-and-pay build"
order: 96
---

Migration 062 (`war-join-in-cost-step`) stopped using the column and left it in place, so
the old container, which names it in its queries, keeps working while a deploy rolls out, and a
code revert still runs. Nothing reads or writes it now: every row is `TRUE`, and new rows take the
default.

Once that has been live for a while (a day or two is plenty, with no revert in sight), drop it in
its own migration: `ALTER TABLE war_participants DROP COLUMN entry_payment_complete`. Then run
`make sqlc`: `WarParticipant` loses the field, and the two migration-062 tests
(`TestMigration062_PendingJoiners` writes the column) go with it.

**Model:** Haiku: settled work, one migration and a regenerate.
