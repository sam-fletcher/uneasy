---
title: "Build ADR-010: the server sends everything a move says as one message"
order: 64
---

Decided by the owner on 2026-12-15. The design, its limits and how to tell it is right are in
[ADR-010](../../decisions/adr-010-one-message-per-move.md): build "The rule", "Chat order" and "In the page",
in one PR. "The likely next step" and the per-player views are not part of it.

**Before the code:** [#514](https://github.com/sam-fletcher/uneasy/pull/514) must have merged, since it changes the
frame tests and the war's panel. The work that saves a plan's move and its close together overlaps in the plan and
roll handlers: whichever merges second rebases, then runs the frame tests and the integration suite again.

**Traps the reviews found**, each easy to miss in the code:

- A request leaves the outbox however it ends: an answer, an error, a panic.
- A chat post or its edit goes behind a non-empty outbox. Posts that skipped it lost log lines after a reconnect.
- The outbox closes outside the plan announcer (`handler/plan_announce.go`), or the announcer's news goes alone.
- When the page holds a message for the wars to be read, its chat lines are added at once.
- The scroll to the top hangs on the hand-kept list today. It moves to "a step that was on screen has gone".
- The poster's own post is drawn from the request's answer, beside the feed's list of posts and never in it. The
  copy goes once that list has held its id, or once a newly loaded live window ends after it. [#524](https://github.com/sam-fletcher/uneasy/pull/524) shows the post its own
  way: replace that, and keep its `repeat_tap.spec.ts` passing. Adding the answer to the list loses any line
  before it that the page missed. Reading the newest posts instead costs a request, shows log lines before their
  step, and still moves past a line whose transaction is open, which a cut socket then loses.
- An old tab doesn't ask for the new form. It gets the same messages one by one, all at the move's end.

**Done when**

- the hand-kept list, `takesStepAway` in `frontend/src/lib/handOff.ts`, is gone, no new one has replaced it, and the
  frame tests (`step_handoff.spec.ts`) pass. The rest of that file holds reads and the war's read-ahead, and stays;
- a test fails if a route that can send bypasses the outbox without being named as chat, and another fails if the
  outbox closes inside the plan announcer;
- every change still reaches everyone it should, in the new form and in an old tab's;
- a post in the middle of a slow move loses nothing, with the socket cut too;
- each of the seven tests ADR-010 names for the poster's own post exists.

Then set the ADR's status to built, and check whether
[the question about the 3-second wait](../questions/hand-off-wait-cap.md) still has a subject. It probably does,
because reads are still held.
