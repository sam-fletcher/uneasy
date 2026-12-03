# Delay reveals: two faces at once land the plan once

Branch `claude/delay-reveals-locked-3bc0c6`. Item: `delay-reveals-both-in-count-races` (deleted).

## What changed and why

`SubmitReveal` (`handler/reveals.go`) served the two delay reveals (`liaise_delay`,
`make_war_delay`) by writing the face and then counting "submitted" against "total" on the
pool, outside any transaction. Two seats submitting together could each count one face (the plan
never got a row; the table waited for ever) or each count two (the delay result, the
"prepared" log line and the focus pass ran twice). A seat tapping twice could also write two
faces: the "already submitted" check was outside the write.

Now every delay face is `submitDelayFace`, one `deps.InTx` transaction that takes
`LockPlanForUpdate` on the reveal's plan first, then re-reads the reveal, checks the seat, writes the
face, counts both numbers and (for the last face) writes `SetRevealComplete`, all through the
transaction's `q`. It is the shape `clSubmitRedelay` already had, for the same reason: the count is taken
under the lock, so of two faces submitted together the second always sees the first and is the only
one that finalizes. The events (`reveal.submitted`, `reveal.complete`) are queued on an `afterCommit`
and sent after the commit. What the result does to the plan (`applyLiaiseDelayResult` /
`applyMakeWarDelayResult`) and the focus pass run once, after the commit, only in the request
that finalized, on a context that is not cancelled with the client (review: a phone dropping just after its tap would otherwise fail the
placement's first read and strand the plan). A refused request (outsider, repeat, completed reveal) rolls back whole.

`finalizeReveal`, the old unlocked finish, is gone: after this change nothing called it.

**Prepare paths (asked in the brief):** both create the reveal in the handler's `OnPrepare`/prepare
step, which runs after `PreparePlan` has inserted the plan, so `plan_id` is always set when the
reveal exists (Liaise: `clHandler.OnPrepare`; Make War: the prepare step in `plan_make_war.go`, which also
adds late joiners to the reveal as entries). Neither makes a reveal before its plan. The redelay
reveal likewise has its plan. So the route now answers 409 to a reveal with no plan, which
only a hand-made fixture could be; it used to finalize with no plan effect.

## How it was verified

All against this worktree's code, on a private database (`uneasy_claude_delay_reveals_locked_3bc0c6`):

- New `handler/reveals_delay_races_integration_test.go`, each case for both reveal types:
  two faces at once (6 fresh games per round; plan lands on `current row + delay`, first slot,
  announced once, focus passed once, exactly one response says `is_complete`); one seat twice at once;
  a seat after completion (409, nothing changes); the finalizing client's context cancelled right after the commit (the plan still lands; fails without the detached context); refused requests leave no write; an injected failure on
  completing the reveal rolls the face back and the seat can submit again; **the deploy**: one face written
  as the old code left it (entry face only), the other seat's request then finishes normally.
- **Fails on `main`:** run before the fix: the two-at-once test fails in every round for both types (both
  requests finalize; the landing is announced twice, the plan placed twice), the same-seat test lets
  both faces through, and the rollback test leaves the failed face behind. Output saved to the
  shared notes folder (`delay-reveals-test-on-main.txt`). The after-completion, refused-request and deploy
  cases pass on `main` too: they pin behaviour the change must not break.
- `make check-fast` and the whole `make test-integration` (every package, ~8 minutes) pass on the private database.
- e2e: `make_war.spec.ts`, `clandestinely_liaise.spec.ts`, `clandestinely_liaise_secret_text.spec.ts`
  against my own server on :8147 (39 passed). No UI changed, so no screenshots.

## Behaviour changes to look at before merging

- A second tap by the same seat is now a 409 even when it races the first (it used to be able to
  write a second face).
- A reveal with no `plan_id` is refused with 409 (was: finalizes with no plan effect). Unreachable in play.

## Open questions for the owner

None.

## Noticed, not fixed

Each has its own item in `docs/work/next/`:

- `make-war-late-join-races-the-delay-vote`: `mwJoinDuringDelayVote` adds a reveal entry with no plan lock, so it can
  change `total` after the last face counted it.
- `delay-reveal-complete-but-plan-unplaced`: the delay result is applied after the commit, as briefed, so a crash or database error
  in that gap leaves a completed reveal and a plan with no row. Narrowed in this PR: that work now runs on a context that
  outlives the client, so a dropped client no longer causes it.
