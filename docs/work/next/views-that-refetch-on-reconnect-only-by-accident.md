---
title: "Pin the views that read again after a reconnect only because something else makes them"
order: 341
---

A view that fetches state for itself and refreshes it on live events misses what happened while the socket
was away (`docs/decisions/recurring-bug-shapes.md`, "A view that holds state it fetched for itself…").
The sweep in the PR that fixed the Shake-Up screen, the ending vote, the delay vote and the war list found
views that are right for a reason nothing pins down. A spec that cuts the socket for real
(`frontend/tests/e2e/helpers/sockets.ts`) and makes a change that leaves the row, the step and the plan as
they were showed each already current, so no listener was added:

- **`ProposeDuelPanel`** (a bout declared while away; `views_reconnect.spec.ts` was green without a
  listener, and the spec was dropped). Its duel state is read on mount, on five `duel.*` events and in an
  effect on `duelRes.phase`, which re-runs on a resync only because the page reassigns the plan and
  `parseResolutionData` makes a new object. If that effect is ever keyed on the phase's value, a bout
  declared in the same phase is missed. Wants a spec that holds it.
- **`HostFestivityPanel`** and **`PlanPanel`'s eligibility** were read, not run: both draw from props the
  page re-reads (the plans, the eligibility key), so a change inside a plan reaches them with the plan.

Pinned already (`views_reconnect.spec.ts`, green without a listener of their own): the chat (a message sent
while away), the dice roll panel (a leverage die added while away; the woken screen draws what a fresh page
does). The Prologue and the war panel have their own specs (`prologue_reconnect`, #510's).

Done when each of the two has a spec that is red without whatever makes it current, or a `TABLE_RESYNCED`
listener that is, with the one-line reason in a comment.
