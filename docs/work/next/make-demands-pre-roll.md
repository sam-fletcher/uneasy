---
title: "Make Demands gets the book's pre-roll narration step"
order: 66
---

Ruled by the owner on 2026-12-03 (private RULINGS, Make Demands), lifting the 2026-07-31 deferral for
this one rule: before the roll, the demander says why their character wants control of the plan and how
they're taking it, as the other plans with a pre-roll do. Help or interfere is decided on what was said, so
the step earns its gate. Changing a plan's declared content and Make War as a target stay deferred.

- The shared pieces exist: `plans/shared/PreRollStep.svelte` and `handler/plan_preroll.go`
  (`requirePreRollOpen`, `openPreRollRoll`, `postPlanNarration`). The narration is logged like the others.
- **Name clash:** in Make Demands' code, "pre-roll" already means the control-leverage and keep-or-change
  windows. Those are a different thing; keep them apart in names and in row state.
- A stand-in (principle 9) and a held winner's decision both touch this plan's start; check the order:
  the narration comes before the roll opens, and so before any held winner's window.
- The difficulty meter would then sit above a real step rather than under the "Targeting" line
  (`notes/plan-legibility-78ff06.md`).

Server state and a new phase in a plan with stand-ins: Sonnet, not Haiku. Verify with `drive-plan` as the
demander, the target's preparer and a third player.
