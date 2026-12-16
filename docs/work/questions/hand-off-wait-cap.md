---
title: "How long should an old step stay up while the next one is on its way?"
checked: "Design principles, decisions (the Motion rulings included), rulings, ADRs and the style guide searched for loading, waiting, timeout and latency: nothing sets a limit on how long a screen may lag behind the server"
---

Two waits are left on the page (`frontend/src/lib/handOff.ts`) since a move arrives as one message
(ADR-010): a player's own read that would take the step on screen away waits for the row state that brings
the next, and a row state that opens a war's hold waits for the wars to be read. `HAND_OFF_MAX_MS` is 3 s,
chosen without a ruling. With the socket down, a read's step changes only when the 3 s run out. The server
has a limit of its own, also 3 s, for a request that holds a move's message back (`hub.OutboxLimit`), and the
two can stack: a request stuck for 3 s, then a page waiting 3 s for its frame.

- **Past 3 s** what is held is applied anyway, and you get the old blank frame until the row state lands.
- **Longer** hides slower server turns, but a lost message leaves the screen
  stale for longer.
- **Shorter** shows the blank frame more often. The slowest hand-off measured,
  with production-like database latency simulated, was 1.7 s.

Keep 3 s, or another figure?
