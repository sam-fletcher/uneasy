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
way has written nothing (the lock is its first statement), so the answer can be a 409/503 "the table is busy, try
again", which a player who is still there sees and one who has gone never does. Pick the value above how long any
legitimate holder keeps a plan row (a move is milliseconds; a few seconds is generous) and well below 30 s. It does not
help a move that is waiting on something other than a row lock (a slow query), and it makes a rare burst of real taps
answer "busy" where it used to wait, so the answer needs a client message ("try again", not an error page).

Other ways to look at: a second, smaller pool for abandoned work (more moving parts), or raising the pool (hides it).

Test it by parking moves on a held plan lock (`holdPlanLock`, `dropRequest`) with a small pool and timing a read.
