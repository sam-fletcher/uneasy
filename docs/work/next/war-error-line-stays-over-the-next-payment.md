---
title: "Make War's error line stays over the next payment after the first one landed"
order: 146
---

**What happens.** A player who owes two battle costs pays one and its answer is lost. The page loads the
table and draws the second payment, with "Could not reach the server… try again" still above it, about a
payment that landed. Read from the code, not run.

**Why.** `MakeWarPanel.svelte` clears `actionError` when the next action is taken or when the screen
turns into another player's copy, not when the same player's step moves on. The other plans file their
line under a key per step (`StepLine`, or `shownError` in `lib/plans/stepError.ts`). The line must still
stay through a load that leaves the payment in front, and a vote's or a withdrawal's report is already
tied to the terms tapped on (`reportFor`, `reportOwnFor`).
