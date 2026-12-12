---
title: "A refetch can take a step away while its message is held"
order: 75
---

The hand-off hold (`frontend/src/lib/handOff.ts`) holds socket messages. A
refetch that lands meanwhile writes to the page directly, and can take the step
away on its own. `supersedePlanFetch` closes this for one plan's refetch. All
of the below is from reading the code; none is reproduced.

- **`refreshAllPlans`** (`ws-handlers.ts`) has no sequence guard. Every war
  event but `war.declared` sets it off, as does `refreshPlan`'s error
  fallback. One still in flight while a `plan.resolved` is held can answer
  "resolved" and take the card. Plausible in Make War and peace resolutions.
- **`refreshActiveScene`** (`routes/table/[id]/+page.svelte`) runs after End
  Scene's answer. If the answer and that read both beat `row_state.changed`,
  the scene panel goes alone. That needs the row state a whole round trip
  late, so it is much less likely.
- **Cost of battle:** when a row state opens the gate, the war's panel draws
  only once the wars are refetched, so the heading may stand over nothing for
  one request.
- **Not checked in a browser:** the war events and `reveal.complete` were not
  part of the hand-off survey's frame checks. Both can arrive ahead of a row
  state.

Start with a frame check in `step_handoff.spec.ts` on a war.
