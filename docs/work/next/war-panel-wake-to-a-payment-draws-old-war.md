---
title: "A tab that wakes to a payment of its own shows the new heading over the old war for a moment"
order: 339
---

**Held (2026-12-24).** ADR-010's "likely next step", one read of the whole step, may cover this fault (its
table says "part (not tried)" for #510, whose review found this). Don't fix it alone unless that step is turned down or a player reports it. The other war item held with it:
[the delay vote opening](hand-off-war-delay-vote-opening.md).

Found while fixing the same gap for the spoils of war (the war panel takes the
page's list of wars on a change of copy when it is provably the later,
`warIsLater` in `lib/warGate.ts`). A watcher's tab that slept through the payer
changing, and wakes with its own payment now due, draws "Your move. Pay the cost
of battle" over the old cost list with no form, until the panel's own read of the
war lands (615 ms with that read slowed by 600 ms; about 20 ms locally). The same
on `main`, so it is not new.

Why the spoils fix does not cover it: the page's resync reads the list of wars
only when the row state's step is not drawn by the list it holds
(`warsDraw`). For an `await_battle_cost` naming the same war that already owes,
the old list "draws", so it is kept and is as old as the panel's war: nothing
there is later.

To look at it: `H1` in the reviewer's probe of #510 (a wake to a payment, the
panel's read held 600 ms). `wakeAfter` in `tests/e2e/make_war.spec.ts` sets up
the same wake (pass `{ surrender: false }`) and records every frame; its frames
for the spoils are asserted, and a test for this one belongs beside it once the
cause is fixed.

Options: have `warsDraw` also ask the list for a cost the viewer is now owed
(the payer in `outstanding_costs` is the one the row state waits on), so the
page reads the wars with the row state; or draw the copy's heading from the
panel's war, not the row state.
