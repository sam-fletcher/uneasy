---
title: "A war's delay vote opens over a half-built panel"
order: 321
---

**Held (2026-12-24).** ADR-010's "likely next step", one read of the whole step, may cover this fault (not
tried; its table counts a delay vote closing, not one opening). Don't fix it alone unless that step is turned down or a player reports it. The other war item held with it:
[a wake to a payment](war-panel-wake-to-a-payment-draws-old-war.md).

The same shape as the cost of battle's hold, which now reads its wars before it opens, on the step before it.
When a war is declared, the row state `await_delay_reveal` opens the vote, and
the page draws it from what it reads apart. Recorded on all three seats at 375px,
with the row state held back 400ms (`slowRowState`, then `recordFrames` from
`frontend/tests/e2e/helpers/stepFrames.ts`; the declarer's preparation step is
the old step), each seat saw:

`prep` → heading over nothing → "Loading…" → the casus belli alone → the war's
sides with "Loading reveal…" → the vote.

The cost of battle's fix does not reach it: `readAhead` (`lib/handOff.ts`,
`useReadAhead` in `MainEventView.svelte`) is asked only about the two row states
`warGateActive` names. To do for the vote what it does for them:

- Ask it about `await_delay_reveal` too. The wars list holds the war of a Make War
  plan (`origin_plan_id`), but a Clandestinely Liaise vote has no war, so it needs
  the plan's type (the row state's `plan_id` in `plans`) before it reads wars, and
  its own panel chunk (`loadPanel('clandestinely_liaise')`).
- The "Loading reveal…" line is `SimultaneousRevealInput`'s first read of the
  reveal (`GET /reveals/:id`), made after it mounts. It needs the same: read it
  ahead and seed the widget (`initial` already exists for render tests).

Check it the way the cost of battle was: a frame check in `step_handoff.spec.ts`
whose step reads `prep` then `card vote+sides`, on time and with the socket late,
and a unit test on `readAhead` for the Liaise case (no war to read).
