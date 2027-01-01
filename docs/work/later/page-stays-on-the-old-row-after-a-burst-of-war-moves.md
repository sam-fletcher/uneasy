---
title: "An open page can stay drawn on the old row after several war payments and a row advance arrive together"
order: 60
---

A player's open page is left on the row just ended, with its heading still asking for the cost of battle and no war
panel under it. It had heard the advance (it read the secrets, the wars and the war again) and drew nothing new for
the 30 seconds the test waited. The game itself had moved on. Rare as seen: the payments and the advance were sent
within a third of a second by a browser spec, and play puts a person's tap between them. A reload is the likely way
out, not tried.

Reproduce: in `war_refusals.spec.ts`, "peace terms whose answer was lost…", take out the wait before
`War.advanceTo(g, 6)` and repeat the test; it failed about one run in four, with the page code as it was before and
after #706's screen commit. The cause is not known; start at the hand-off gate (`lib/sync/handOff.ts`), which holds a
move's frame until the wars are read.
