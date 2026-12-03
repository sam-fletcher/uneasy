---
title: "Host Festivity: two writers of the festivity state that are not routes still save it unlocked"
order: 73
---

Left by the festivity-locking piece (`notes/objective-hofstadter-e1f8af.md`): every route that saves the
festivity now does it under the plan lock (`hfRunLocked`), but two writers are not routes and were not
converted.

- **`hfHandler.OnResolve`** (`handler/plan_host_festivity.go`) records the host's own outcome at kickoff. It
  runs from `startPlanResolution`, whose `PlanDeps` is built with no connection pool (`&db.Store{Q: q}`), so
  it cannot open a transaction (`InTx` would panic), and it runs *after* the `plan.resolving` broadcast. A
  guest who acts in the milliseconds between the status flip and that save can have their opt-out overwritten
  by the host-outcome save. A fix without a transaction: write the host's key with one `jsonb_set`
  statement instead of loading and saving the blob.
- **`hfFestivityAfterDuel`** (`handler/plan_host_festivity_availability.go`), called from
  `announcePlanResolved` when the nested Propose Duel resolves. It loads the festivity, clears
  `PendingDuelPlanID` and saves. The festivity is paused until then, so nothing else writes it, except a
  festivity route that read the state in the instant after the duel's status flipped (it clears the pending
  duel in memory too, then saves). The caller is not in a transaction, so the plan lock would be released
  the moment the statement ends; the fix is to lock the parent in a transaction in the duel's resolution
  path, which belongs with the duel's own locking work.

One more thing to record, from the same piece: `end-event` now breaks or moves several of one player's assets
inside a single transaction that already holds the plan lock. Make War's join takes
`LockAssetsByOwner … FOR UPDATE` (`db/queries/assets.sql`) on the same player's assets, so the two can wait on
each other in opposite orders. Postgres fails one side with a 500 rather than hanging. Not reproduced; the
lock order the festivity keeps is plan row first, and Make War takes no plan lock.

Neither writer above has been reproduced; both windows are a few milliseconds wide.

**Done when:** a test holds the plan row and fires a guest's opt-out through the window (for `OnResolve`) or a
route through the duel's resolution (for the second), and the guest's edit stands.
