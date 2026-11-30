# A plan's panel is handed only its own roll

## What changed and why

**Symptom.** A Propose Duel spawned by a Host Festivity on the same row showed the
festivity guest's resolved roll ("Rolled MAR · 1 distinct face, difficulty 2") on its
card before the duel had rolled.

**Cause** (the item's guess was right). `MainEventView` keeps one `activeRoll` per
row and passed it, and the `rollOutcome` / `rollActive` derived from it, to whichever
plan panel was on screen without comparing the roll's `plan_id` to the panel's plan.
Two things went wrong, not one: the roll was *drawn* in the duel's card (the card
draws the page's roll as a step), and it was *read* — `rollOutcome` was `'mar'`, so
the duel's roll phase saw a result it had not rolled (its winner-takes-N picker reads
`activeRoll.result` / `difficulty` from that roll).

**Fix**, where the roll is handed out: `PlanPanel` (the only component that knows
which plan is resolving) now gives a resolving plan only the roll whose `plan_id` is
the plan's (`lib/plans/rollOwnership.ts`). `activeRoll`, `rollActive` and
`rollOutcome` in the shared context all follow that roll alone, so every panel is
covered, not only the duel's. The roll step the card draws is gated the same way.
With no plan resolving (the preparation step) the row's roll passes through as before.

One deliberate exception, for drawing only: a counter-propaganda's roll is still drawn
in the Spread Propaganda it answers, because that is the only place the table sees it
(`rollDrawnOn`). It is drawn, never read: the parent's `rollOutcome` no longer follows
the counter's outcome.

An open roll is always drawn (`rollDrawnOn`), whoever owns it. The card claims the roll
step on mount, so the page draws nothing below it: an open roll the card refused would be
drawn nowhere, and its leverage and Ready controls would vanish with the game stuck. No
path to that is known; this is a safety net. The plan still reads no outcome from it.

Several panels already guarded on `plan_id` themselves (Spread Rumors, Spread
Propaganda, the demand overlay, `diceNotYetLanded`); those guards are now redundant
but harmless, and I left them.

## How it was verified

- New e2e spec in `host_festivity.spec.ts` (guest mar → host challenges carol → carol
  accepts, at 375px as carol): **red** on the unfixed build (`Rolled MAR` on the duel
  card), green with the fix.
- `rollOwnership.test.ts` unit tests for the helper, including that an open roll is
  always drawn.
- `PlanPanel.test.ts` renders `PlanPanel` through `svelte/server` with the lazy panel
  swapped for a probe, and pins both halves: the festivity's resolved roll is neither
  drawn on the duel's card nor read as its outcome. With the context filter undone, 2 of
  its tests fail (outcome, and an open foreign roll giving `active`); with the draw gate
  undone, 1 fails (the roll drawn).
- The skill edit (a bug-shape bullet in `diagnosing-bugs`) is outside the brief: the table's
  one-roll-per-row shape is a new kind of bug, and that skill is where those are listed.
- `make check-fast`: passes.
- e2e against my own server (`:8147`, private database): host_festivity, propose_duel,
  spread_propaganda, spread_rumors, seek_answers, make_demands, exchange_courtiers,
  chronicle_histories, propose_decree, make_introductions, reaim — see the PR for the
  result.
- Not run: `make test-integration` (no Go code changed).

## Behaviour changes to look at before merging

- On a festivity that has had a duel, once the duel is done the festivity's card no
  longer shows the *duel's* roll as a step (it is not the festivity's roll).
- A Spread Propaganda panel no longer reads the counter-propaganda's make/mar as its
  own outcome while the counter's roll is on the table (it still draws that roll).

## Open questions for the owner

None.

## Noticed, not fixed

- The war panels (`warCtx` in `MainEventView`) are still handed the raw row roll. Make
  War and Clandestinely Liaise read no roll, so nothing shows, but they would need the
  same filter if one ever does.
