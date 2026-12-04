# Make Demands gets its narration step before the roll

Branch `claude/demands-pre-roll-003e72`. Tracker item `make-demands-pre-roll` (deleted).

## What changed and why

The owner ruled on 2026-12-03 that a demand, like the nine other plans with a pre-roll, opens with the
demander saying why their character wants control and what they are doing to take it, and only then rolls.
Help or interfere is decided on what was said, so the step is a gate.

- **Name, chosen so it can't be confused.** Make Demands' code already says "pre-roll" for the
  control-leverage and keep-or-change windows, which are decisions on the *target* plan's roll after the
  demand has finished. The new step is the demand's *own*, so everywhere it is the **narration**:
  `narration_done` (state), `demand-narrate` (route), `mdNarrationOpen` (helper), `Narrate.svelte`, step label
  "state the demand". Comments in the new files say why.
- **Order against the existing windows needs no ruling.** Those windows live on the target plan, which only
  starts once the demand has completed, so the narration (before the demand's own roll) is always first.
  No question filed.
- **Server** (`handler/plan_make_demands.go`, `plan_make_demands_narration.go`): `OnResolve` re-aims first,
  as before, then parks the plan with no roll and writes nothing; an absent flag is an open step.
  `demand-narrate` reuses `requirePreRollOpen`, `postPlanNarration` and `openPreRollRoll`, and runs in one
  transaction under the plan row lock (`LockPlanForUpdate`), so a double tap posts once and opens one roll
  (the other plans' cast routes post before they create the roll and don't lock; not changed here, see below).
  `ResolvingWaitees` names the demander for this step.
- **A target lost while the demand waits.** `OnResolve` checks the target once, at kickoff, but the roll and its
  difficulty are now built at narration, possibly much later. I could not show that nothing can change the target
  in between, and the check is cheap, so `demand-narrate` asks again
  (`reaimHoldAtResolve`) inside its locked transaction. A lost target pauses the demand for a re-aim, or closes
  it with no effect if nothing is left to aim at, exactly as at kickoff; the request gets a 409 and posts nothing.
  Tests: `..._ATargetLostWhileWaitingSendsItToReAim`, `..._ATargetLostWithNothingElseClosesTheDemand`.
- **Client** (`demand/Narrate.svelte` on the shared `PreRollStep`, `MakeDemandsPanel`, `stepLabels/make_demands.ts`,
  `resolutionData/make_demands.ts`): "narration open" is one pure function, `demandNarrationOpen`, read by both
  the panel and the step label. Who acts is `planActors(...).deciderID`. Watchers get PlanPanel's usual grey copy
  of the demander's screen. The difficulty meter and "What can happen" now stand over a real step.
- **Narration posts to the log** as the demander's own scene post, like the others.
- **Tooling:** `plandriver setup make_demands -force make|mar` still reaches a forced roll in one command: it
  completes the narration with a stock line (`demand-narrate`, `stockPreRoll` in `cmd/plandriver/prep.go`) and
  then forces. Without `-force` the plan is left at its narration, which is the screen worth looking at.
  `-result` is unchanged. `drive-plan` and `DEVELOPMENT.md` say so. e2e helpers narrate before rolling.
- **Private rulings:** the "Make Demands has no pre-roll narration step" line in the departures list is removed
  (the ruling itself was already recorded).

### Who acts

The demander narrates, with no stand-in. This is already ruled (RULINGS, perform-steps): a perform-steps stand-in
holds the post-roll steps only, and the pre-roll stays with the preparer, as in the duel's bouts and the comment in
`plan_preroll.go`. So the server uses `requirePreRollOpen`'s strict preparer check. The client uses `planActors`
and gets the same player for a second, independent reason: no demand can be drafted on another demand
(`ValidatePreparation`), so a demand plan never has a stand-in. `standInLines.test.ts` pins it (every seat, with
the demand present).

### Deploy: demands parked on old code

Decided from stored state, never the flag alone (`mdNarrationOpen` server, `demandNarrationOpen` client): a roll for
the plan, a recorded `outcome`, a draft pick or a placed counter each mean "past it". The only roll-less demand a
deploy can find is one paused for a re-aim; it has not rolled, and narrates after the re-aim. Tested in
`TestMakeDemandsNarration_ADemandAlreadyPastItIsNeverPulledBack` (five stored states) and the panel/label tests.
A tab open on old code shows a waiting heading with no form for a demand that newly parks at its narration, until
reload; nothing it can send gets a 500 (every early make-choice, draft, counter and complete is a 4xx, tested).

## How it was verified

See the PR for the run lists. Against my own build on a private database: `make check-fast`; the integration suite;
the Make Demands, re-aim, finished-lines, Make Introductions, Seek Answers, Clandestinely Liaise and Spread Propaganda
e2e specs against my own server; 375px before/after as the demander, the target's preparer and a third player.

## Behaviour changes to look at before merging

- A demand no longer rolls the moment it starts. The demander writes first; the roll (and the vote step) comes after.
- The demand's narration is a scene post at the demand's row, in the same place as the other plans' narrations.
- A demand whose target is lost while it waits for its narration pauses for a re-aim (or closes) when the demander tries to narrate, instead of rolling against a plan that is gone.

## Kept on purpose

The explicit narration case in `ResolvingWaitees` returns what the generic case would. It stays as documentation:
it names the step (and its reason to exist) where the next reader looks for it, and no test can tell it from the
generic case; the PR says so.

## Open questions for the owner

None filed.

## Noticed, not fixed

- **A watcher's roll step stays gold.** In a watcher's copy of this step the heading "State the demand" is grey
  (`--color-text-gold` re-pointed by `[data-watching='true']`; computed `rgb(190, 187, 176)`, the same as "Waiting
  on"), as every PlanPanel pre-roll step is. The roll step that follows is drawn by `DiceRollPanel`, which has no
  `data-watching` ancestor, so for a watcher "Call a difficulty vote?" is still gold (`rgb(200, 169, 110)`), before
  this change and after. That is why the before and after screenshots look different: the new heading follows the
  grey rule; the roll heading is the one that doesn't. Not changed here (it is every plan's roll, not this one).
- `postPlanNarration` swallows an insert error. The comment claimed the text is also kept in `resolution_data`;
  that is true for Spread Propaganda and Spread Rumors only, not Seek Answers or Make Demands. The comment now says
  so. Make Demands' route is safe because it runs in a transaction (a failed insert aborts it, so the words and the
  roll go together or not at all); the callers outside one can still lose the words.

- Spread Propaganda's and Spread Rumors' cast routes post the narration *before* creating the roll and take no
  plan lock, so a double tap can post the narration twice (the roll is protected by the one-open-roll index).
  Seek Answers creates the roll first, so it can't. Make Demands' route locks; the other two could take the same shape.
- The open step reads "State the demand" over a "Make your demand" box title (the other plans do the same:
  "State the rumor" over "Spread the rumor"); wording is the owner's call.
