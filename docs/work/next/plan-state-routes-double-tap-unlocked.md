---
title: "The rest of the plan routes still read, change and save resolution_data with no lock"
order: 160
---

Found by the plan-write-races session ([#233](https://github.com/sam-fletcher/uneasy/pull/233)); reproduced
on `spread_rumors.spec.ts` "mar: break and hide land…", which failed 5 runs of 25.

**The bug.** A route that reads `resolution_data`, changes its own field and saves the whole blob drops
whatever another request of the same player saved in between. Two taps on different steps (break and hide
on Spread Rumors) lose one step's counter, so the plan can never complete. A double tap on one step passes
the "not yet done" guard twice and spends twice (a second marginalia torn, on the same asset).

**Locked since** (`updatePlanLocked`, [handler/plan_lock.go](../../../handler/plan_lock.go): the plan row
first, the guards re-checked on the locked row, everything through `tx`): Seek Answers' every route
(`seek-cast-roll`, `declare-truth`, `ask-question`, `answer-question`, `veto-question`, `break-resource`,
`reveal-secret`, `seek-forfeit-step`) and Spread Rumors' `break-target`, `hide-source` and `sr-forfeit-step`, and every cast that opens a plan's roll:
Spread Propaganda's `sp-cast-roll`, Spread Rumors' `sr-cast-roll`, Chronicle's `cast-roll`, Make Introductions'
`finalize-peers`, Propose Decree's `call-roll` and Exchange Courtiers' fair-trade decline (`castPlanRoll`,
[handler/plan_preroll.go](../../../handler/plan_preroll.go): the plan's state, the narration or line and the roll
with its dice and participants in one transaction).
A converted route re-checks its guards on the locked row, Seek Answers' open-question pause included, and
its lines and events are held until the commit. Host Festivity,
Liaise, Propose Duel and Decree's `InTx` routes, `chMarChoiceInTx`, `miMarOutcomeInTx`,
`miMarginaliaInTx` and `mdNarrateHandler` were already locked.

**Still unlocked**, in the order to convert them (each: move the guards and the saves inside
`updatePlanLocked`, pass `tx` to everything, add a `raceHeld` test in
`plan_routes_lock_integration_test.go` and a case in the held-route table):

1. Routes that spend something on a double tap or an overlap:
   - Spread Rumors: `sr-counter-rumor`, the take-consent routes and `srCommitTakeConsent`,
     `stashSecretRumor`. These come before the options are committed, so no panel shows one beside a
     converted step: only a second tab or device, or a reload, can overlap them.
   - Spread Propaganda: `spBreakSelfHandler`, `spGivePeerHandler`, `spCreateArtifactHandler` (already a
     transaction, but takes no plan lock), `spForfeitStepHandler`, `spDeclineCounterHandler`,
     `applyCoOpt`.
   - Exchange Courtiers: `messyBreakHandler`, `ecRiposteBreakHandler`, `ecRiposteSurrender`, and the fair-trade
     offer and accept.
   - Make Demands: `mdDemandLeverageHandler`, `mdDemandRetargetHandler`, `mdDraftChoiceHandler`,
     `mdCounterDemandHandler`.
   - Chronicle: `chMakeStepHandler`. `MakeChoice` and `applyAutoChoiceOnRoll`
     (check how `CompletePlan` resolves the plan from inside the lock before nesting).
2. Narrative routes (a text and a counter): Propose Decree's `pdStartDebateHandler`, `pdAmendDecreeHandler`,
   `pdSkipAmendHandler`, `pdSetAddendumHandler`, `pdEnactLawHandler`; Make Introductions' `createPeerHandler`,
   `miStoreResData`, `scheduleDelayedArrival`; the re-aim helpers. Lower harm, but the same lost-update shape.

Each unlocked read of `planRollIsMar` before a lock is the same shape: it should be read on the locked row.

**Static test, not yet written:** beside `TestPlanStateSavedThroughOnePath`, fail a `saveResolutionData` call
outside `updatePlanLocked` or a plan-locked transaction unless the route is listed with a reason. Show it
failing on a real violation and on empty input, as `work-session` §4 asks of a new guard.

**Client side, nothing to change:** Tear, Hide, Reveal and Skip already return early on a busy flag of their
own (`btBusy`, `hsBusy`, `brBusy`, `rsBusy`), so one tab can't double-tap one control. What overlaps is two
different forms on screen at once (Hide beside Skip, Tear beside Reveal), a second tab or device, or a reload,
so the guard has to be the server's.

**Closing a plan:** two requests that each land the last step both reached `autoCompleteIfDone`, both read the
plan as resolving and both closed it ("resolved" posted twice). `finalizePlanResolution` now closes with a
conditional update (`SetPlanResultIfResolving`) and says whether it did, so the loser announces nothing. The
other closers (`resolvePlan` called directly by Host Festivity, Make War, the fizzled re-aims, Liaise and
Exchange Courtiers' own `setPlanResult`) still close unconditionally; each is inside a locked or single-actor
step today, so none is known to double-close.
