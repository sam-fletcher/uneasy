---
title: "Make War: the server still takes war moves in the Shake-Up and after the game ends"
order: 339
---

The owner's ruling of 2026-12-24 (RULINGS, Turns, scenes and the record, "Once the game has ended nothing in it changes").
The other writes are refused (`handler/ended.go`); the war routes are what is left. They were held back because
[the peace-terms item](war-withdraw-peace-terms-and-join-heading.md) was rewriting the same files and adds a sixth route,
`withdraw-peace`.

Read in the code on 2026-12-24, not tried:

- `pay-battle-cost`, `propose-peace`, `vote-peace`, `take-surrender-asset` and the new `withdraw-peace` need the check.
  None of `handler/plan_make_war*.go` read the game's phase when this was filed.
- Nothing ends a war when the Main Event does, and the Shake-Up starts at row 14 (`BeginShakeUp`), so a war still running
  has nothing paid for the current row: as far as the code shows, `pay-battle-cost` and `propose-peace` would take it.
- `join-war` needs no check: its window at the cost of battle needs the row state `AwaitBattleCost`, which only the Main
  Event has (`computeRowStateForGame`), and its other window is an open delay vote, which holds the row. Pin it with a
  test.
- Only the Main Event's view draws the war panel and its bands, so there may be no control to hide.

**Refuse them in the Shake-Up too.** Asked on 2026-12-24, the owner answered that the server has no reason to accept a
move from a screen that is a whole phase out of date; the coordinator read that as a yes. It is not a quoted ruling.
Record it in the rulings with the code that makes it.

**Using the check:** `holdGameOpen` inside the move's transaction, before it locks anything else: the game's row first,
then wars, then assets. It takes the phases the move is closed in, each with its refusal, so the war moves declare their
own: the Shake-Up needs words that don't say the game has ended. `handler/ended.go` says why the lock is taken, and
when it must not be.

**Test each route in both the Shake-Up and `ended`.** A phase left out of a move's list, or an empty list, lets the
move through without a word.
