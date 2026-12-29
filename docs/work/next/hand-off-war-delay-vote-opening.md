---
title: "A delay vote opens with its tiles one beat behind the panel"
order: 321
---

The hand-off gate now holds the move that opens a delay vote until the page has the wars (a Make War) and the
panel's code, so the war's words and sides arrive with the heading (`useReadAhead` in `MainEventView.svelte`;
frame tests in `step_handoff.spec.ts`). Two parts are left, at a war's vote and a Clandestinely Liaise's:

- **"Loading reveal…" still shows for one request.** It is `SimultaneousRevealInput`'s first read of the reveal
  (`GET /reveals/:id`), made after it mounts. Reading it ahead too means seeding the widget (its `initial`
  prop exists for render tests). A seed must not go stale: the panel can remount long after the frame, and a
  seeded reveal from before a face was committed would draw the tiles open again. A reveal is sealed, so what
  is read ahead stays the viewer's own answer to their own request.
- **A tab that wakes into a vote declared while it was away still builds in pieces.** The resync has no frame
  to take the new plan from, so `readAhead` does not know its type and asks nothing (read from the code, not
  tried).
