---
title: "A watcher’s phone that slept through a turn change shows the last player’s draft as the new player’s"
order: 340
---

Occasional (one phone asleep). On `main` before #593, which did not change it.

Alice has Make War open with bob picked, and carol, watching, sees it. Carol's
phone sleeps, the turn passes to bob, and carol wakes to bob's copy with Make War
open and alice's picks in it, until bob opens a row of their own.

**Cause.** `preparePlanDraft` is cleared only by live events in
`routes/table/[id]/ws-handlers.ts`: `focus.changed`, and `plan.prepared`. A
phone that was away gets neither, and no load of the table clears it (the only
writers are those handlers).

**What the fix must keep.** A reload in which the turn has **not** changed
keeps the draft: it is what the watcher is looking at, and the server holds no
copy to read again (ADR-006, the prep draft). The draft carries `player_id`, so
it can be judged against the focus player the load brought.

**The spec** cuts the watcher's socket for real (`tests/e2e/helpers/sockets.ts`):
the turn passes while it is down, and a second case where nothing changes keeps
the draft.

`sceneSetupDraft` is cleared the same way (only by live events: `focus.changed`
and `scene.started`), so it is likely to share the fault. Seen by reading only;
check it with the same spec.
