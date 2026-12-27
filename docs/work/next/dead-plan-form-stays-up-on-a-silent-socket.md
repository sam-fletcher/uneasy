---
title: "A refused or lost tap on some plan forms leaves the dead form up until the socket reconnects"
order: 145
---

**What happens.** On a socket that is up but brings nothing, a move lands and its answer is lost, or the
move was already made elsewhere. These forms show the error and load nothing, so the form stays, the next
tap is refused, and it stays still. Only a reconnect (or a reload) moves the page on. The heading and the
Waiting On bar stay old too, so they agree with the form. Read from the code, not run; the same before
and after the change that added `afterFailedMove`.

**The tool.** `afterFailedMove(err, rereadLists)` in `frontend/src/lib/plans/stepError.ts`: call it in the
form's catch and await it with the button still busy. It loads the table when the page may be behind.
Two things to check with it:

- **The refusal's line must be filed under a key per step** (`StepLine`), or it outlives the step the load
  moves on from. Seek Answers and Spread Propaganda still file every step after the roll as one.
- **A step component is rebuilt** when the screen turns into another player's copy, so anything it
  remembers across that must live in the panel.

**The forms** (under `frontend/src/lib/components/plans/`):

- every plan's `PrepForm.svelte`;
- `shared/CompleteButton.svelte`, `SimultaneousRevealInput.svelte`, `HostFestivityPanel.svelte` (end);
- `courtiers/`: `MessyBreak`, `PickChoice`, `Riposte`;
- `duel/`: `SetupPhase`, `BoutsPhase` (declare), `RollPhase`;
- `festivity/`: `ChallengeBanner`, `HostChoosing`, `HostPendingMar`, `InsistFlow`, `SocializingTurn`
  (challenge and guest choice);
- `histories/PickMar`;
- `liaise/`: `SecretsWeKeep`, `ThingsWeShare`, `TogetherAtLast`;
- `propaganda/`: `AfterChoices`, `BreakSelf`, `CreateArtifact`, `GivePeer`, `PickOptions`, `PreRoll`
  (decline);
- `rumors/`: `AfterChoices`, `CounterRumor`, `PickOptions`, `TakeAssets`;
- `seek/`: `AnswerQuestion`, `AskQuestion`, `BreakResource`, `DeclareTruth`, `MarPenalty`, `PickOptions`,
  `RevealSecret`.

Calls that open a dice roll already load the table (`canCast`), so they aren't listed.
