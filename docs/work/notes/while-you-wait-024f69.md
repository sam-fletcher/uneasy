# while-you-wait-024f69

## What changed and why

Owner ruling of 2026-12-03 (private DECISIONS, "Several players acting": the optional move's heading, and the amended "Edges"): "Your move" over a viewer's own optional move below a watcher's copy read as "the game is waiting on you", and Host Festivity's End the event is the host's own step, not an optional move.

1. **The heading.** The own-moves blocks of `HostFestivityPanel` and `MakeWarPanel` now open with `StepHeading` in a new `whileYouWait` mode (`whileYouWaitHeading(label)` in `lib/stepHeading.ts`): "While you wait" in the who-line's own style (`.who-you`, so no new colour), then the move's step label at full heading size (the deep-gold `.step-label`). Reusing `StepHeading` meant no CSS was copied.
   - Festivity: "The festivity", the label the game uses when it waits on a guest (`hostFestivityStepLabel`).
   - War join: the join has no heading of its own, so it takes the step it belongs to, worded as the game words it: "The delay reveal" before the war has a row, "Pay the cost of battle" after (joining then *is* paying it). The two phrases moved into `lib/plans/stepLabels/make_war.ts` and `waitingOn.ts` reads them from there, so they cannot drift.
2. **End the event.** It is the step's main button, drawn in the body for the player the screen is drawn *as*: live on the host's (or the Make Demands winner's) own screen, greyed and inert (`copyGuard`) in a guest's copy of it. It is gone from the `own-moves` block, and that block is only drawn when the viewer has a move (never an empty "While you wait"). The note under End now says "your" or "the host's" by whom the screen is drawn as, not by who is looking.

Server: unchanged. The guard is already there: `hfEndEventInTx` refuses a second End and an End before every guest has settled with a 409 (`requireResolving`, `EventEndable`, `hfRefusePaused`, under the plan lock), and `TestHostFestivity_Race_EndEventWhileLastGuestOptsOut` covers the race. The display-only change is safe across a deploy: a tab on old code still works.

**Who acts, and what each sees**

| | Actor's own screen | A watcher's copy |
|---|---|---|
| Festivity, host (End) | End is the main button, in the body (unchanged) | the same screen, End greyed and inert |
| Festivity, host (earned makes, a pending mar) | in place, in the body (unchanged) | under "While you wait" · "The festivity", live |
| Festivity, guest | Roll / Opt out in the body (unchanged) | an IOU holder's "hold over the host" goes under "While you wait" when they are in a copy; in the driven game the IOU holder was still a waitee, so it stayed in place on their live screen |
| War, preparer / participant | unchanged | n/a |
| War, outsider who can join | n/a (an outsider is never a waitee) | under "While you wait" · "The delay reveal" or "Pay the cost of battle", live |

## How it was verified

Against this branch's code:
- `make check-fast` passed.
- `make test-integration` on a private database (`uneasy_wyw_integ`, dropped afterwards), not `uneasy_test`.
- e2e: `host_festivity` and `make_war` specs against a private server on :8173 and a private database. `host_festivity.spec.ts` needed three lines changed: it looked for the old `.sub-heading` and said a guest never sees End.
- Vitest: with the two panels reverted to main, five of the new or changed tests fail. The "no empty While you wait" and "normal colours" cases are guards that hold either way.
- Screenshots at 375px before (main's docker server, same commit as this branch's base) and after, each opened and read, in the PR.

Not run: nothing outside the above; no desktop width.

## Behaviour changes to look at before merging

- A guest watching the host's copy now sees End the event, greyed, once the game waits on the host alone.
- The host's own screen looked identical before and after in the screenshots.
- A guest's own moves under a festivity copy are rare: guests are waitees while they owe anything, so the common "While you wait" in Host Festivity is the host's own earned makes.

## Open questions for the owner

- The war join has no step heading of its own in the code. I used the phase's label ("The delay reveal" / "Pay the cost of battle"); "The delay reveal" over a join control reads as if the move is the vote. Filed as `docs/work/questions/war-join-heading-under-while-you-wait.md`; "Join a side" is one string in `lib/plans/stepLabels/make_war.ts`.

## Noticed, not fixed

- `phases/ShakeUpView.svelte` is left alone as asked (#281 removed its own-moves block).
- The brief's festivity viewpoint "a guest with their own move under the copy" was not reachable in the game I drove (the guest holding an IOU was a waitee, so on their own live screen). The festivity "While you wait" screenshot is the host's earned makes; the guest case is covered by the render test only.
