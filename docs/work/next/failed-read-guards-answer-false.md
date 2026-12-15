---
title: "Stop checks reading a failed read as no, which can let a write through"
order: 316
---

Some checks answer false, zero or nothing when their read fails, and the
route acts on that. Two kinds, both left out of the fix for lookups
([read_failed.go](../../../handler/read_failed.go)) because each needs a new
error return.

**A write gets through** (outside a transaction; inside one, the failed query
stops the commit anyway):

- `requirePreRollOpen` ([plan_preroll.go](../../../handler/plan_preroll.go)):
  an unreadable roll looks like no roll yet. **The worst one, so start here:**
  the Spread Propaganda and Spread Rumors cast-roll routes have no later check,
  and the one-open-roll index stops only a second *open* roll, so a plan whose
  roll has resolved could be rolled again.
- `validateSceneTiming` ([scenes.go](../../../handler/scenes.go)): an
  unreadable resolving plan lets a scene be set while a plan resolves.
- `finalizePeersHandler`
  ([plan_make_introductions.go](../../../handler/plan_make_introductions.go),
  "plan roll already exists"): the same check as `requirePreRollOpen`, written
  out again.
- `ReAimOwedGuard` ([plan_reaim.go](../../../handler/plan_reaim.go)): a plan
  paused for a new target is let through.
- `performStepsWinner` ([demands.go](../../../handler/demands.go)) answers 0,
  so `actsForPreparer` lets the preparer act in the stand-in's place and
  refuses the stand-in.
- `leverageBlockedByDemandWinner`
  ([rolls_leverage.go](../../../handler/rolls_leverage.go)) answers
  "not blocked".

**A player is refused**, as though the thing weren't there or weren't theirs:

- `canEditLaw` and `canEditRumor`
  ([laws_rumors.go](../../../handler/laws_rumors.go)).
- Validators that return only a message, such as `clValidateMeetingPeer`,
  `miValidateOtherPlayer` and several plans' `ValidatePreparation`.

The guard in
[failed_read_guard_test.go](../../../handler/failed_read_guard_test.go) does
not see either shape. These are examples, not the whole list: look for a
helper with a query inside and no `error` among its results.
