---
title: "Try again, or say so, when a read the table page starts for itself fails"
order: 322
---

Now that a failed read answers 500 instead of a quietly emptier 200, a few
reads the table page starts on its own, outside the connection's resync,
swallow the failure and are never asked again. Each keeps what the screen
already holds, which is the safe half, but a screen that held nothing stays
that way, with nothing said.

- `HostFestivityPanel`'s fallback `getRoll` for its own roll's outcome
  (`HostFestivityPanel.svelte`, the effect near line 205): it sets
  `fetchedForRollID` before the fetch, so a failure leaves the outcome none and
  neither a retry nor a reconnect asks again. A retry needs care not to loop:
  clearing `fetchedForRollID` in the catch re-runs the effect at once.
- `PhaseChanged` in `routes/table/[id]/ws-handlers.ts` starts
  `loadGameState('live')` unawaited. The page has already switched the phase by
  then, so a failed load leaves the new phase drawn from the old phase's data,
  and only the next reconnect repairs it. The retry for a failed load lives in
  `createConnection`, which this call bypasses.

(`fetchRoll`'s failed fetch is retried now: the failed-read routes PR.)

Found while checking what the page does with the routes that now answer 500
(the failed-read routes PR).
