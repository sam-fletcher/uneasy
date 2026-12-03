# Shake-Up: once the reaction gate closes, the cost is fixed

Branch `claude/shakeup-gate-closes-2f54b4`. Item: `questions/shake-up-react-after-gate-closes.md` (answered by the owner on
2026-12-03 and deleted). The ruling is in the private RULINGS file, Shake-Up section.

## What changed and why

The server used to take an adjust or a pass from any other token-holder for as long as a spend was open, so after
every other token-holder had passed (the gate closed) a late raise could still land. It also cleared every pass,
so the spender could race it with Pay and take the effect before the others had finished deciding. Now:

- **Adjust and pass are a 409 once the gate has closed** ("the reaction window has closed: the cost is fixed now").
  "Closed" is `shakeUpGateClosed(pending)`, one function in `handler/shake_up_pay_abandon.go`. The commit's "waiting on
  …" refusal, the adjust and pass refusals, `GetShakeUp`'s `commit_ready` and `computeShakeUpWaitees` all use it, so
  none can disagree.
- **Adjust, pass and commit are each one transaction under the spend's row lock.** New sqlc query `LockShakeUpSpend`
  (`FOR NO KEY UPDATE`: the adjustment and pass inserts take KEY SHARE on the spend, and `FOR UPDATE` would block them;
  never the `games` row). Each route locks the spend, re-reads the open state, the gate and the player's pool from the
  transaction's queries, writes, and announces through `deps.InTx`'s held manager, so a refused request changes and
  announces nothing. The commit moved into the transaction too (the check and the payment are one step).
- Side effects of taking the lock, all in the same direction: two lowers at once at cost 2 used to both read cost 2 and
  both land (cost 0, under the ADR-008 §1 floor); now one is a 409. One reactor with one token adjusting twice at once
  now gets one 200 and one 409 instead of racing a stale token count.
- **Who must act** already agreed: `computeShakeUpWaitees` names the pending reactors, then the spender alone once
  none is left, and `shakeUpWaitingOn` in `waitingOn.ts` does the same from `commit_ready`. No change, but the closed
  branch now says why in a comment.
- **Client** (`ShakeUpView.svelte`, script and markup only, no `<style>`): `viewerReacts` (the viewer's own "Your move"
  under the copy) also requires `!commitReady`, so it is never drawn once the server would refuse it. The
  reactor-screen buttons and the "each token of yours…" line are also gated on `!commitReady`, as belts. A refused
  adjust or pass shows the server's message in the step's error text, plainly, and refreshes the view.

## How it was verified

All against this branch's code, on a private database (`uneasy_claude_shakeup_gate_closes_2f54b4`), servers on 8194
(after) and 8196 (a build of `origin/main`, for the before shots), both stopped afterwards.

- `make check-fast`: passes.
- `make test-integration`: the whole suite passes on the final code. (An earlier run, before I changed two existing tests,
  failed only those two: they adjusted after the gate had closed, which the ruling now forbids; see below.)
- New `handler/shake_up_gate_closes_integration_test.go`, a fresh game per round, six rounds for the races:
  adjust + last pass together; late adjust + Pay together (also checks the loser posted nothing and sent no
  `shake_up.adjusted` frame to a watcher's socket); two raises together; two lowers together at the floor; one
  token adjusted twice together; plus the sequential 409s and the unchanged-cost case.
- **Each bites on `origin/main`'s server code** (restored `shake_up_pay_abandon.go`, `shake_up.go`, `wait_state.go` with the tests
  kept): `AdjustAndPassAreRefused`, `UnraisedCostIsFixedToo`, `AdjustAndLastPassTogether` (6/6 rounds), `LateAdjustAndPayTogether`
  (6/6), `TwoLowersTogether` (5/6) and `OneTokenAdjustedTwiceTogether` (4/6) fail; the two "still allowed while the gate is
  open" tests (`APasserMayStillAdjust`, `TwoRaisesTogether`) pass there, as they should. The two lowers and
  one-token races are probabilistic on `main` but fail overall.
- Vitest: `shakeUpCopy.test.ts` changed from "a watcher with a token gets his own reaction under the copy once the commit is
  ready" to "gets a plain copy"; it fails on the old `ShakeUpView.svelte`.
- e2e on my own server: `shake_up` and `shake_up_copy` pass (7 tests), plus a new `shake_up_copy` test (gate closes: watchers
  get a plain copy, and the server 409s a late adjust and pass). The new test fails against the `origin/main` build.
- 375px screens (dev-seeded games), before = `origin/main`, after = this branch: the commit step on a raised cost as the
  spender (unchanged) and as a watcher who still holds tokens (before: Raise/Lower/Let it stand under the copy; after: a plain
  copy); the reaction step as a reactor and as the spender (unchanged); and a tab left on a stale view pressing Raise after
  the gate closed, showing the 409 message in the step.

Existing tests changed: `TestShakeUpReactionGate_AdjustResetsPasses` made b adjust after both had passed (now forbidden), so it
has only a pass first; `TestShakeUpAuction_TokensStrictlyDecrease` passed for every non-spender including players at 0 tokens,
and the last holder's pass now closes the gate, so it passes only for the players the gate is still waiting on.

## Behaviour changes to look at before merging

- A **repeat pass** after the gate has closed is a 409 too, as is a pass by a player at 0 tokens once the gate has closed (while it is open such a pass still
  succeeds). Before, both were no-op successes. The ruling says passing is closed, so I did not exempt a retry: a double-tap on the *last* Let it stand
  shows the refusal message beside a pass that did land. The buttons disable while a request is in flight (`busy`), so a
  double-tap should not happen; a retry after a network failure could.
- **Deploy.** A game parked with the gate closed and the spender choosing behaves as before for the spender and everyone
  watching; only a late adjust or pass is now refused. A tab on old code still drawing Raise gets the 409 and shows the
  server's message in the step's error text (screenshot in the PR). The reactor's view then catches up from the next
  refresh. No migration, no payload or response shape change.
- Commit is now one transaction, so a failure part-way (say the effect can't apply) rolls the token deduction back. It used to
  leave the extra tokens burned on a half-applied commit.
- With `extra == 0` the spender still presses Commit, as today, so the spender is still the waitee there. The brief said
  "nobody when it auto-completes"; I read "as today" as no change to that press and did not add an auto-commit.

## Open questions for the owner

None new. (The question file is deleted.) One for later, only if wanted: the brief's "nobody waits when it
auto-completes" would need the server to commit an unchanged spend when the last reactor passes, which no ruling asks for.

## Noticed, not fixed

- `ShakeUpAnnounce` still checks for an open spend and inserts outside a transaction, and `shake_up_spends_open_idx` is not unique,
  so two announces at once may both succeed. I did not test it. Filed as `next/shake-up-double-announce.md`.
- A red dot on the viewer's own chip in the roster shows in the after shots for a watcher with nothing to do. It is there
  before this change too; I did not look into what raises it.
