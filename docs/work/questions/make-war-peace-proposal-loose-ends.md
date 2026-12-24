---
title: "Can a peace proposal be withdrawn, by paying or by a button, and should the app carry out any agreed terms?"
checked: "Rulings read: Make War (agreed terms are kept and are words, 2026-11-26; whether terms may move assets is left open there; a surrender closes a proposal nobody is left to vote on, 2026-12-17) and Plans in general (the game waits on one step at a time, which doesn't say whether a payment may take a proposal back). Principle 4 and Notifications read: no deadlines or skipped votes for a player who doesn't answer, so a proposal that times out isn't on offer."
---

Three things are left from the questions first filed on 2026-11-07. (Settled since: a non-participant may join while a
proposal is open; a surrender now counts the votes again.)

**1. May the proposer take their proposal back?** An unanswered one blocks the row's payments and any new proposal
until someone votes. The server already takes a "reject" from the proposer, which closes the proposal, but the screen
shows them only "You voted: accept". **Recommendation:** yes, a "Withdraw" button for the proposer, with a log line
that says they withdrew rather than that they rejected their own terms.

**2. If the proposer pays instead, is that refused, or does it withdraw the proposal?** The screen hides the payment
form while terms are on the table, but the server takes the payment (from a stale tab, say) and leaves the proposal
open. The code's own comment says nobody can pay then (`mwBattleCostWaitees`, `handler/plan_make_war_costs.go`;
nothing in `mwPayBattleCostInTx`, `handler/plan_make_war_payments.go`, looks for a proposal). Read, not run.
**Recommendation:** refuse it, since proposing peace is the proposer's choice for that row, and question 1's button is
the way back. A payment that carries a surrender needs its own answer: it goes through the same route, and the
suggestion is to keep allowing it. A surrender counts the votes again, but that closes the proposal only if everyone
left has accepted; otherwise it stays open after its proposer has surrendered, so say what happens to it then.

**3. Should the app carry out any terms?** The book lets terms be anything the active participants agree, such as
exchanging assets, patching up a broken one, or resolving a plan nobody prepared. The app keeps the words and the
table does the rest by hand. But handing over an asset can't be done by hand at all today, so that term can't be kept.
**Recommendation:** start with that one: a way to hand an asset over, and leave the others as words.
