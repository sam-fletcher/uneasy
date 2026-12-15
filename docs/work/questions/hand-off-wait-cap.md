---
title: "How long should an old step stay up while the next one is on its way?"
checked: "Design principles, decisions (the Motion rulings included), rulings, ADRs and the style guide searched for loading, waiting, timeout and latency: nothing sets a limit on how long a screen may lag behind the server"
---

The page keeps the step on screen until the message bringing the next one
arrives (`frontend/src/lib/handOff.ts`). `HAND_OFF_MAX_MS` is 3 s, chosen
without a ruling. The player's own reads after a tap wait the same way, so
with the socket down their step changes only when the 3 s run out.

- **Past 3 s** the held messages are applied anyway, and you get the old
  blank frame until the row state lands.
- **Longer** hides slower server turns, but a lost message leaves the screen
  stale for longer.
- **Shorter** shows the blank frame more often. The slowest hand-off measured,
  with production-like database latency simulated, was 1.7 s.

Keep 3 s, or another figure?
