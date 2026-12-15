---
title: "A refetch can take a step away while its message is held"
order: 75
---

The hand-off hold (`frontend/src/lib/handOff.ts`) holds socket messages. A
refetch that lands meanwhile writes to the page directly, and can take the step
away on its own. `supersedePlanFetch` closes this for one plan's refetch.

**Reproduced: a player's own refetch after a tap.** `refreshPlans` (and, after
End Scene, `refreshActiveScene`, both in `routes/table/[id]/+page.svelte`)
writes what it reads straight to the page. When the answer to the tap and those
reads arrive before `row_state.changed`, the card or scene goes alone: a blank
play column, with the heading over nothing, until the row state lands. The
socket and the requests are separate connections, so a player whose socket
stalls for more than a round trip (a lossy mobile network) can see it.

- Seen once on the nightly's runner with two workers: `step_handoff.spec.ts`,
  "a plan changed just before it resolves", frames card, none, setup.
- To reproduce, hand every socket message to `slowRowState`'s handler 200ms
  late (a `setTimeout` around its `server.onMessage` body,
  `tests/e2e/helpers/stepFrames.ts`). All three hand-off tests then fail with
  that blank frame for the player who tapped.
- The spec can fail this way on a busy machine until the app is fixed. Waiting
  longer in the helper would hide the gap, so fix the app.
- A check for "is a hand-off being held" covers only a refetch that lands after
  `plan.resolved` has arrived. One that lands before it takes the step too.

**From reading the code, none reproduced:**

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

Start with the reproduced one. For the war paths, start with a frame check in
`step_handoff.spec.ts` on a war.
