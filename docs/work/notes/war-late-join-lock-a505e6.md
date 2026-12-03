# Make War: a late join takes the plan lock (war-late-join-lock-a505e6)

## What changed and why

`mwJoinDuringDelayVote` (`handler/plan_make_war_join.go`) added a war participant and a
delay-reveal entry with no lock. The delay reveal's faces are counted under the plan's row
lock (`submitDelayFaceInTx`), so a join landing as the last face was counted could add its
entry after the "submitted" against "total" count: the reveal closed without the joiner's
face, or closed first and left the joiner's entry pending on a completed reveal.

The join is now one `deps.InTx` transaction:

- `LockPlanForUpdate` first (`FOR NO KEY UPDATE`; `games` is never locked). Checked that
  `submitDelayFace` locks the same row: it takes `LockPlanForUpdate` on `*reveal.PlanID`,
  and the war's delay reveal belongs to the war's plan.
- The reveal, the war and the game are re-read through the transaction's `q`. A reveal that
  completed while the request waited is a 409 ("the delay vote has just closed…"), not a
  join: the war is under way and can only be joined in the cost of battle.
- The participant is added with `JoinWarParticipant` (rows affected), so a double tap by the
  same player is a 409 rather than a silent no-op. The reveal entry's error is no longer
  swallowed (`_ =` before): inside a transaction an ignored failed statement would poison it.
- The event and the log line go out through the callback's held `tx.Manager`, so a refused
  or rolled-back join announces nothing. `broadcast_after_commit_test.go` stays green.

`reveals.go` and `applyMakeWarDelayResult` are untouched.

## How it was verified

All against this branch's code, on private databases (`uneasy_claude_war_late_join_lock_a505e6`
for the integration suite, `uneasy_war_late_join_e2e` for the e2e server on :8187; both for
dropping):

- `handler/plan_make_war_join_delay_races_integration_test.go`, new:
  join and last face at once (fresh game per round); the same with two joiners; two joiners
  at once; the join parked on a held plan lock while the reveal closes (deterministic,
  must be refused); the opposite order forced (join first, so the reveal waits for the
  joiner, who then closes it); a join after completion changes nothing (no participant, entry,
  charge, log line or event); a join whose transaction rolls back at the last moment changes
  nothing.
- Proved against `origin/main`'s `plan_make_war_join.go`: five of the seven fail there
  (the race rounds show "a completed reveal must have no entry still pending", the two
  forced-order tests time out because the old join never waits for the lock, the rollback
  test sees the join succeed and the event escape). **Two pass on main and are guards, not
  proofs:** two joiners at once (the old code coped, as the participant insert and the
  entry insert are independent), and a join after completion (that path is the cost-of-battle
  join, which was already refused).
- In the plain race test no round happened to go join-first (the faces are quicker than the
  join's three extra statements); the forced-order test is what covers that ordering.
- `make check-fast` and the full `make test-integration` (see the PR for the final result),
  and the 27 `make_war` e2e specs, on my own server. No screen changed, so no screenshots.

## Behaviour changes to look at before merging

- A join that was waiting behind the last face now answers 409 where it used to be accepted
  into a reveal that had already closed. A tab on old code just sees that 409 on a late join.
  Nothing stored changes shape.

## Open questions for the owner

None.

## Noticed, not fixed

- `mwJoinHandler` still decides "delay vote or under way" from a reveal it reads before any
  lock. That is safe now (the transaction re-reads and refuses), but the refusal says "just
  closed" rather than the cost-of-battle line the under-way path gives. Fine as is.
