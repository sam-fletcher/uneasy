---
title: "A turn's end still reads the row state one statement at a time under the game lock (8 round trips)"
order: 73
---

`commitStepFive` (`handler/turn.go`) re-checks the row state inside its
transaction, under the game's row lock. A transaction is one connection, so
`loadRowStateReads` runs its eight reads in turn there: 8 of the 23 round
trips between "Refresh" and the next step when the turn advances the row (about
200ms in production, by the 25ms-per-trip model), and the same on every
`prepare-plan`.

- **Do not** run them on the pool while the transaction holds the lock: each
  request would hold one connection and wait for more, and enough waiting
  requests exhaust the pool and deadlock.
- A pgx batch would send all eight at once on the transaction's connection.
  sqlc cannot generate it (its `:batch*` forms repeat one query), and neither
  tracer on the pool sees batches: `ops.DBTracer` (the database-failing alert)
  and `middleware.QueryTracer` (the dev trip count) would both need the batch
  hooks first.
- The budgets in `handler/handoff_trip_budget_integration_test.go` show the
  saving.
