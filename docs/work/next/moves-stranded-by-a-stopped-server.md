---
title: "A server stopped between the steps of a move still strands a duel's last bout and the plans that close themselves"
order: 342
---

`MovesOutliveTheConnection` ([middleware/moves.go](../../../middleware/moves.go)) lets every writing request run to
its end when the player's connection drops, so a move no longer stops half done because a phone went. It cannot
carry a move past the server stopping (a deploy, a crash) or past the request timeout (30 s). Where a move is not
one transaction, a stop between its steps strands the same way a dropped phone used to. Found reviewing #507. All
of it is on `main` too. (The casts were the same shape, a plan saved as "dice cast" before its roll was made; #511's
`castPlanRoll` made each cast one transaction, so they are closed. PR 2a of
[plan-state-routes-double-tap-unlocked.md](plan-state-routes-double-tap-unlocked.md) did the last bout's roll and the
close of a plan after its choice; what is left is below.)

- **The last bout and the roll's outcome: fixed (PR 2a).** The last bout, its final roll's resolution, the
  outcome the roll applies by itself and the close that follows are one transaction (`finalizeRoll`,
  `pduelSettleFinalRoll`), as is a choice and the close it leaves (`makeChoiceLocked` through
  `updatePlanLocked`). A stop between any two of them leaves the plan as it was, and the retry is the move.
- **Closes still after their move, not yet one transaction with it.** They stay while their routes are unlocked:
  Exchange Courtiers' messy-break, riposte-break and fair trade (step 3), Propose Decree's enact-law (step 5),
  Make Introductions' arrival and create-peer (step 5), Make Demands' draft pick and counter-demand (step 4), and the
  unlocked Spread Propaganda/Rumors routes behind `withAutoComplete` (step 2). (`CompletePlan`, Make
  Introductions' mar and marginalia routes and Spread Rumors' lapse are one transaction with their close since PR
  2b.) Stopped between the save and the close, a plan is left finished but resolving; a Propose Duel has no
  Complete button, and Exchange Courtiers, Propose Decree and Make Introductions have none either, so nobody can
  finish it. `autoCompleteIfDone` (the retry of a refused choice, `withAutoComplete`) is the repair, and it does
  not reach a Make Introductions plan stranded by the old mar or marginalia routes: their repeat is refused
  before it, and the panel has no Complete (`POST /complete` would close it; no button sends it). The list is
  `plan_closers_guard_test.go`; delete this bullet with its last entry.
- **A duel the old code left at its final roll.** Reachable on `main`: the last bout was committed and the
  final roll created, then the server stopped, so the roll sits with every die faced, no participants and nobody
  named to act on it. A review tried every plan and roll route as every player and found no way out: the bout's
  retry, make-choice and `/complete` all answer 409. #525 stops the state arising (the last bout and its roll are one
  transaction) but does not repair a duel already in it, as agreed; the "Try the roll again" button cannot help,
  since the roll has no participants to tap it. A repair would be a sweep that settles a plan's open roll with no
  participants, or a one-off fix of the rows in a live game.
- **A stop just after the commit.** The close is whole in the database, but what follows it is not: the festivity a
  duel was nested in is freed (it ignores a resolved duel, and frees itself at the next guest's action), and the
  row state starts the next plan. Loading the page computes the row state (`handler/phases.go`) but broadcasts
  nothing, and no button on the page calls `/resolve`, so a table whose next plan is pending waits until some other
  action broadcasts the row state (leveraging an asset, a chat nudge). The explosive finale's last row (its
  terminal advance, in `broadcastRowState`) is the same. This is on `main` too, and far less than a plan nobody can
  finish. A repair would be a kickoff on page load or a periodic sweep: not built.

Test it by stopping the move at the query after the save (`stopAt` in `close_in_one_transaction_integration_test.go`,
which fails the named query in the transaction or on the pool): a dropped connection no longer does, but a stopped
server does exactly this.
