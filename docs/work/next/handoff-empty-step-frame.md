---
title: "The step area goes blank for a frame at a hand-off"
order: 72
---

A step hands over in two socket messages: the content event (`scene.ended`,
`plan.resolved`) takes the old panel away, and `row_state.changed` brings the
next one. The server does its database work between the two, so a frame can
paint with the heading over nothing. Everyone sees it, the player who acted
too. Seen at scene → preparing (the faded heading also shows bright for that
frame) and at a plan resolving → the next scene's setup; other content events
that take a panel away were not sampled.

The watcher's "Ping me" row used to vanish in that frame and no longer does:
it holds for `COPY_HOLD_MS` (`frontend/src/lib/pingMe.ts`). The panel itself
still blinks.

A fix has to make the two land together: the client keeping the old panel until
the row state arrives, or the server sending one message that carries both.
`slowRowState` in `frontend/tests/e2e/watcher_ping_row.spec.ts` makes the gap
long enough to see and to test.
