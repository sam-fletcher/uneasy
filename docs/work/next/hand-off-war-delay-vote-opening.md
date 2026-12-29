---
title: "A tab that wakes into a delay vote declared while it was away still builds in pieces"
order: 321
---

The hand-off gate holds the move that opens a delay vote until the page has the wars (a Make War) and the
panel's code, so the war's words and sides arrive with the heading (`useReadAhead` in `MainEventView.svelte`;
frame tests in `step_handoff.spec.ts`). The vote's form is drawn with them at once, locked, until its first
read of the reveal answers (`SimultaneousRevealInput`).

One part is left, at a war's vote and a Clandestinely Liaise's:

- **A tab that wakes into a vote declared while it was away still builds in pieces.** The resync has no frame
  to take the new plan from, so `readAhead` does not know its type and asks nothing (read from the code, not
  tried).
