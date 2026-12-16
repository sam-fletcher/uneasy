---
title: "Build ADR-010: the server sends everything a move says as one message"
order: 64
---

Decided by the owner on 2026-12-15. The design, its limits and how to tell it is right are in
[ADR-010](../../decisions/adr-010-one-message-per-move.md): build "The rule", "Chat order" and "In the page",
in one PR. "The likely next step" and the per-player views are not part of it.

**Traps the reviews found**, each easy to miss in the code:

- A chat post or its edit goes behind a non-empty outbox. Posts that skipped it lost log lines after a reconnect.
- The outbox closes outside the plan announcer (`handler/plan_announce.go`), or the announcer's news goes alone.
- When the page holds a message for the wars to be read, its chat lines are added at once.
- The poster's own post is drawn from the request's answer, beside the list and never in it, and only while the
  list lacks its id. [#524](https://github.com/sam-fletcher/uneasy/pull/524) shows a post after a lost live event
  by its own means: replace that, because reading the newest posts while a log line still waits in the outbox
  brings the lost lines back.
- An old tab doesn't ask for the new form, and gets the messages one by one, as now.

**Done when** the list in `frontend/src/lib/handOff.ts` is gone and the frame tests (`step_handoff.spec.ts`)
pass without it; a test fails if a route that can send bypasses the outbox without being named as chat; a post in
the middle of a slow move loses nothing, with the socket cut too; and each of the six tests ADR-010 names for the
poster's own post exists. Then set the ADR's status to built, and check whether
[the question about the 3-second wait](../questions/hand-off-wait-cap.md) still has a subject.
