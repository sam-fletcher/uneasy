# Propose Duel: the take is one list and one button; a stand-in owns a make's claim

## What changed and why

Two tracker items (`duel-take-list`, `duel-roll-phase-stand-in`), both in
`plans/duel/RollPhase.svelte`.

**The take as a list.** After the final roll the winner no longer meets a take-or-spare
button layer. When there is a decision, the loser's staked assets are listed at once (the
existing `CardPicker`, capped at the count) with one main button:

- nothing ticked, on a mar: "Spare alice" (the spare);
- some ticked, short of the count: disabled, "Pick 1 more";
- the full count ticked: "Take 2 staked assets" ("Take 1 staked asset").

A make has no spare, so nothing ticked reads "Pick 2 more" and waits. A make with no
choice (it takes everything or nothing) still settles itself with no screen. A mar whose
count is every staked asset gets the list too (tick them all to take, or spare). The
count ruling is unchanged and the server's validation is untouched: a make's take is
exactly the result, a mar's exactly the difficulty or a spare.

Dropped as redundant: the "Choose 2 of alice's staked assets to take:" lead-in (the step
heading and the button say it), the `Take 1/2` counter, the "Spare … instead" second button
and the separate take-all/spare screen with its own two buttons. Kept: the "X may take N
staked assets from Y, or spare them." line and `EndsNote`. The picker's own label repeated
the line above it, so it is visually hidden (`labelHidden`, a new optional prop on
`FormField` and `CardPicker`) and stays for screen readers, reworded to "Check the staked
assets to take" because a stand-in picks for someone else.

The ticks are filtered against the staked assets still on the table (`liveSelection`): a
ticked asset destroyed while the claim waits (`settleDuelClaimsAfterDestroy`) used to keep
counting, so the button offered to take a card that was gone and the server answered 422.
More ticked than the count reads "Untick N" and is disabled (it cannot normally happen).
`initialPicked` seeds the ticks so a render test can pin them.

The button's state is a pure function, `takeButton(outcome, picked, count)`, exported from
the component's `<script module>`, so the ticked states are pinned in Vitest without a DOM.

**The stand-in claim.** `RollPhase` took the make's winner to be `plan.preparer_id`. It now
uses `planActors(plan, plans)`: on a make the **decider** (the Make Demands perform-steps
stand-in, else the preparer) owns the picker and the button, and the **recipient** (the
keep-assets winner, else the preparer) is who "takes" in the line. A mar is unchanged: the
target alone. The before screenshots show the bug: with bob as stand-in and alice the
preparer, alice got the picker (the server refuses her) and bob got nothing.
`ProposeDuelPanel` passes `plans` down (one line; there was no other way to reach them).

## How it was verified

All against this branch's own build (private server on :8151, private databases, dropped
afterwards):

- `make check-fast`: passes (2726 Vitest, svelte-check, lint, Go unit).
- Vitest: `duel/RollPhase.test.ts` (unticked states for a mar's opponent, loser and watcher;
  a make with no spare; ticked states: "Pick 1 more" disabled, "Take 2 staked assets"
  enabled, a mar with one ticked; a ticked asset since destroyed; `takeButton` for every state) and `standInLines.test.ts` (a make
  from every seat with a stand-in and a keeper who are two other players, no demand, a
  stand-in who keeps the assets too, and a mar from every seat).
- Bite: with `RollPhase` reverted to `plan.preparer_id` the stand-in cases fail (5 failures);
  with the ticks left unfiltered the destroyed-asset case fails; restored they pass.
- e2e: `propose_duel` (12) and `make_demands` (19) pass. `propose_duel` covers a take
  (mar, one pick, make with a real pick, a 1v1 mar and the tie) and a spare, driving the
  ticks and the button's label through the real page.
- 375px before and after screenshots, as winner, loser and watcher, for a mar with a real
  pick, a mar whose count is every staked asset, and a make with a real pick (also one
  and two ticked), plus a stand-in's make from the preparer, the stand-in and the loser;
  attached to the PR.

Not run: `make test-integration` (no Go changed). No e2e of the stand-in claim click itself;
its screens are screenshotted and the line is pinned in Vitest, and the server side of the
claim is already covered by the Go integration suite.

## Behaviour changes to look at before merging

- A mar's opponent now sees the pile at once instead of a "Take … / Spare …" choice first.
  A mar whose count is every staked asset needs the staked assets ticked to take (before:
  one "Take all" button); "Spare alice" is the button until one is.
- The main button changes label as the picks come, and "Pick N more" is disabled.
  Ticking fewer than the count never submits.
- With a Make Demands stand-in, the preparer no longer sees the picker; the stand-in does.
- `FormField` and `CardPicker` gain an optional `labelHidden` prop (default off, so no other
  picker changes).
- `sharedRecipes.test.ts` counted two `step-actions` in `RollPhase`; it is one now.

## Open questions for the owner

- Nothing.

## Noticed, not fixed

- A duellist's ticks live only in their own browser, so the loser and the watchers see the
  line but not the winner's picks while they choose. It was so before this change.
