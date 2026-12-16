---
title: "Moves abandoned by their player keep waiting on a plan lock and can starve the pool for 30 seconds"
order: 344
---

Found reviewing #516. A move now keeps running after its client goes, up to the 30 s request timeout, where the
cancel used to free its database connection at once. Moves wait for the plan's row lock (`updatePlanLocked`,
`LockPlanForUpdate`) and a waiting move holds a pool connection. With a pool of 3 and a 6 s deadline, three
abandoned moves waiting on one locked plan made another player's read take 5.67 s; it takes 10 ms on `main`. Live,
that could reach 30 s. The pool is pgx's default, `max(4, CPUs)` (see `cmd/server/main.go`, where the pool is
built), and nothing sets a `lock_timeout`.

A `lock_timeout` well under the request timeout bounds it: `SET LOCAL lock_timeout = '5s'` at the start of
`InTx`/`updatePlanLocked`'s transaction makes a move that has waited that long for a row lock fail with `55P03`
(`lock_not_available`) and roll back, rather than hold its connection to the 30 s deadline. A move that fails this
way is rolled back whole when the lock is the first statement of its transaction, which it is in every
transaction I checked (`updatePlanLocked`, the plan/war/spend/tone/game/asset lock calls: each takes its lock first
and writes after). The answer can then be a 409/503 "the table is busy, try again", which a player who is still there
sees and one who has gone never does.

**It does not mean the request wrote nothing.** `lock_timeout` rolls back the transaction that waited, not the
writes the request already made outside one. A lock taken after a first, autocommitted write fails with the write
standing: `hfClearPendingDuel` ([handler/plan_host_festivity_availability.go](../../../handler/plan_host_festivity_availability.go))
locks the festivity after the duel's result is stored (now `handOffFromDuel`, after the duel's own close has
committed; before PR 2a of `plan-state-routes-double-tap-unlocked.md` it ran from `announcePlanResolved`), and its
failure is only logged, so a timeout there leaves a resolved duel and a festivity
still naming it (harmless now: the panel and the server ignore a resolved duel, but nobody is told). The same goes
for every close that still follows a saved choice in a step of its own (`maybeAutoComplete`, `autoCompleteIfDone`:
their lock wait, or a plain `UPDATE` of a row another transaction holds, comes after the choice committed; the
routes moved onto the lock close inside it, `plan_closers_guard_test.go` lists those left), and for any plain `UPDATE`/`INSERT`
that waits on a row lock mid-transaction, which `lock_timeout` also covers. I read where every `Lock*` call in
`handler/` sits (most are inside an `…InTx` helper that locks first; the delay-vote join, marginalia, step five, tone and
the shake-up spend I read in place, the rest by their names) and found `hfClearPendingDuel` the only lock taken after a
request's first write; the
closes wait on the plan row through their own statements, not a `Lock*` call. Treat a timeout as "this statement's
transaction rolled back", never as "nothing happened", and put a lock before the first write. Pick the value above how long any
legitimate holder keeps a plan row (a move is milliseconds; a few seconds is generous) and well below 30 s. It does not
help a move that is waiting on something other than a row lock (a slow query), and it makes a rare burst of real taps
answer "busy" where it used to wait, so the answer needs a client message ("try again", not an error page).

Other ways to look at: a second, smaller pool for abandoned work (more moving parts), or raising the pool (hides it).

Test it by parking moves on a held plan lock (`holdPlanLock`, `dropRequest`) with a small pool and timing a read.
