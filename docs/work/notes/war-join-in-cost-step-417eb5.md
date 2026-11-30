# war-join-in-cost-step — hand-over note

Branch `claude/war-join-in-cost-step-417eb5`. Built from `docs/work/next/war-join-in-cost-step.md`
(deleted), from the owner's 2026-11-30 rulings (round 13 of the design board).

## What changed and why

**The problem.** An outsider could join a war under way at any moment and pay the entry whenever
they liked. They could sit "joining, entry to pay" for rows, then spend a break mid-duel.

**The rule now.** A war under way is joined only in the cost of battle, the step at the start of a
row, an open peace proposal included. Joining and paying are one request. The delay vote is
unchanged: joining is free and has no payment.

**Server** (`handler/plan_make_war_join.go`, new; `plan_make_war.go`, `plan_make_war_payments.go`,
`plan_make_war_costs.go`, `wars.go`).
- `POST /join-war` takes `{side, payments: [{opponent_id, choice, marginalia_id | asset_id_1+asset_id_2}]}`.
  Under way it refuses (409) unless the game is at the cost of battle (`ComputeRowState` is
  `AwaitBattleCost`, so nothing above it in the chain, such as an open roll, the endgame vote or a
  surrender claim, is holding the table) **and** this war still owes a cost this row
  (`mwJoinWindowOpen`; the war-state view reads the same function). It then needs exactly one
  payment per opposing participant who hasn't surrendered (400 otherwise; 409 for an opponent who
  isn't one).
- The join and its payments run in **one transaction that locks the war** (`LockWarForJoin`, a
  `FOR UPDATE` that conflicts with the key-share lock any cost or participant insert takes), then
  reads the game row, the window, the participant check and the payments inside it. So a last payer who
  finishes the cost between a check and the write can't leave the join recorded against a stale row,
  and two taps of the button charge once (the insert is `:execrows`; zero rows aborts).
- **Every payment is checked before any is made** (`mwValidateJoinPayments`, after the joiner's assets
  are locked), because the effects broadcast as they go and the tearer is granted the torn asset's
  secrets: a refused payment would otherwise have announced a tear that then rolls back. A refused join
  broadcasts nothing and reveals nothing (tested with a registered hub client and a secret). Each payment
  is recorded as `is_entry` against the row being played, so it is that row's payment against that
  opponent, and `MissingBattleCosts` then makes opponents who had already paid owe once more, against
  the joiner, with no new code. The joiner owes nothing more this row, so outsiders never hold the step.
- `pay-war-entry`, `mwPayWarEntryHandler`, `AddWarParticipantPending`, `SetWarParticipantEntryComplete`,
  `PendingSides`, `war.entry_completed` (Go and TS) and `entry_payment_complete` are gone.
- `GET .../wars` and `war-state` gain `join_open` (this war's cost is being paid now) and
  `next_join_row` (the row it can next be joined; null when none is left). `mwNextJoinRow` is shared by
  the refusal and the view, so the line players read and the row the server names can't differ.
- Peace voters are the active participants, so a joiner votes with no change; votes already cast stand
  (tested).

**Migration 062 (expand only).** It tidies pending joiners and **leaves the column**, unused:
Railway runs the old and new containers side by side, and the old binary's queries name it. A
follow-up item drops it later (`docs/work/next/drop-entry-payment-complete.md`). For a pending joiner on a live game:
- *paid nothing*: deleted, sent back outside. No break was made, so nothing is lost; they can join at
  the next cost step like anyone else.
- *paid against some opponents, not all*: kept and made an ordinary participant
  (`entry_payment_complete` set TRUE, so the old binary agrees). Dropping them would undo breaks
  already made. **But** the cost of battle counts only the row being played: on the deploy row their
  earlier entry payments count only if made on that same row; otherwise they owe the full cost against
  every opponent, every opponent owes once against them, and the cost gate reopens, even mid-plan
  (the gate ranks above a resolving plan). The PR has the query to run on production first.
  Tested: `TestMigration062_PendingJoiners`.
- A joiner deleted for having paid nothing is gone silently (the log said they joined).

**Frontend.** `WarStatus.svelte` is the way in. In the cost step, picking a side draws one payment per
opponent with `BattleCostForm` (new `mode="entry"` use: `fixedOpponentID`, `onChange`, no button of its
own) and the one main button joins and pays; it waits until every opponent has a payment and no two
clash (`joinPaymentsClash`). Outside the step the two Join chips are faint (disabled), Stay out is live,
and one line names the row (`joinClosedLine`). The sheet leaves the way in to the play area while the
cost is being settled there (`settledInPlay`). The entry section in `CostOfBattle.svelte`, `joining,
entry to pay` and `payWarEntry` are deleted.

## How it was verified

Against this worktree's own code, on private databases and a private server:
- `make check-fast`: passes (lint included).
- `make test-integration`: passes (new `plan_make_war_join_integration_test.go`).
- Each refusal and the combined join-and-pay are tested: no payment, wrong opponent, a repeat, a
  note that isn't yours, a one-asset leverage, a bad side, outside the step (on the war's own row, and
  after the cost is paid), clashing payments (rolled back whole), leverage against several opponents,
  an opponent who had paid owing again, a join during an open peace proposal, the delay vote left free.
  I mutated the window check and the one-payment-per-opponent check out, and the tests failed.
- Added after review, each shown to fail with its guard removed: a double submit (in turn and at once) charges once; a join under an open roll is refused; a refused join broadcasts nothing and grants no secret; migration 062's two cases; the proposer owing against a joiner.
- e2e: `make_war.spec.ts` (27 tests, two new, one rewritten) against my server on `:8147`.
- Looked at at 375px with the `drive-plan` recipe: the joiner (outside the step, in it, with a note picked,
  after joining), the opponent who had already paid (owes again, against the joiner), and a join during an
  open peace proposal (the joiner gets Accept and Reject, the proposer's accept stands).

Did **not** run: the other e2e specs, desktop width, a four- or five-player war on screen.
The transaction's rollback is proved by the clash test passing, but I did not mutate the transaction out.

## Behaviour changes to look at before merging

- **A join is now refused between cost steps**, including on the war's own row and in rows the war waits
  before it begins, which could be joined before. The 409 names the row.
- **The window is the game's cost step and this war's cost**: `AwaitBattleCost` and this war still owes.
  With two wars, one paid and one owing, only the owing war can be joined. While a surrender claim or an
  open roll sits above the cost gate, the chips are faint and the line says to wait for it.
- **Joiners pay out of the usual reverse-power order**: they pay as they join, not when their turn comes.
- **The migration's two cases** (above). The partly paid case re-opens the cost gate on the deploy row. Deploy
  while a row's cost step is open, before any plan on that row resolves, so the reopened cost lands inside the
  step it belongs to (deploying after the step has passed reopens it mid-row, possibly mid-plan); or settle those
  joiners by hand first.
- A war whose last joinable row is past 13 says "can't be joined any more".

## Open questions for the owner

None filed; the two choices above are the ones to confirm.

## Noticed, not fixed

- `mwApplyBreakAsset` needs a `marginalia_id`, so a blank asset (no marginalia) can't be offered as a
  break for the cost of battle, though `breakAsset` destroys one outright (`asset_effects.go`). The
  picker only lists assets with an intact marginalia, so it is consistent today.
- Only a database error mid-join (not a player's mistake) can still roll back after a payment's events have gone out: the broadcasts happen before commit. It can leave a note shown torn on other boards until a reload, but cannot reveal a secret (the grant event carries ids only, and clients re-read visibility from committed rows). Fixing it is shared infrastructure, filed as `docs/work/next/broadcast-after-commit.md`.
