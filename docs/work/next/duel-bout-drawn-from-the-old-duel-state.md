---
title: "Propose Duel: between bouts the card shows the old state under the new step, for a beat"
order: 345
---

A move's frame brings the row state and the plan's row, but a duel's panel draws its bouts from the duel's own state,
which is masked per viewer and read after the frame (`ProposeDuelPanel.svelte`). So when a bout is declared or
answered, the heading names the next player while the card still shows the bout before, for about a request's time.
Seen at 375px with the reads slowed: "Bout 2 of 1 · This is the last bout", with no call in it, for about 0.6s.

One way: hold the frame until the duel's state is read, as `readAhead` (`lib/handOff.ts`) does for a war. That slot
holds one reader, so it must work beside the war's, and for a duel inside a festivity.
