---
title: "A statement's first run on a connection costs a round trip our counter doesn't show"
order: 75
---

pgx prepares each statement the first time a connection runs it (its default
query mode caches prepared statements), and that is a round trip of its own.
The pool closes a connection left idle for two minutes
(`poolMaxConnIdleTime`, `cmd/server/main.go`), and moves in a play-by-post game
are often further apart, so a move may run most of its statements cold. The
prepare is in neither the trip counts of the dev `db trace` line nor the trip
budgets (`handler/handoff_trip_budget_integration_test.go`); the line's `db_ms`
does include its time.

Measured once, in the review of sam-fletcher/uneasy#622, with 25ms simulated a
trip and every statement cold, a turn's end took:

- 1.30s reading the row state one statement at a time under the lock;
- 0.83s reading it in one batch (which prepares its eight statements together);
- 0.78s one at a time in pgx's `exec` mode, which prepares nothing.

`exec` mode isn't a switch to flip: 503 handler tests failed in it, mostly with
"invalid input syntax for type json".

**To do:** find out how often production's connections are cold, and what a safe
way to stop paying for it would take.
