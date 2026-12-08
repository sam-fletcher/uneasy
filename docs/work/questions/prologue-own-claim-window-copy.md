---
title: "After you claim a tile, should your own screen stay for a few seconds, or go straight to the copy?"
checked: "The private decisions file, Several players acting, Round 16: 'A player the game waits on sees their own live screen', 'a finished player', and 'The Prologue gets the copy too' (2026-12-08) rule who sees a copy and where the viewer's own move sits. None says what a player sees in the seconds after their own claim passes the turn. The Prologue's choosing redesign (the motion beat, 'Round 2 §3c') gives those seconds a job (a confirmation line and the tile's pulse) but predates the copy."
---

Built as the Prologue's own claim leaves it: for the six seconds the confirmation line is up
(`JUST_CLAIMED_MS`), the claimer keeps their own live screen, with the line "Claimed The Monarch · made
2 assets · took …" and the pulse on the tile they just took, and the step heading keeps its gold. The copy
of the next player's screen starts when the line clears. The turn has already passed, so the who-line
above says "Waiting on carol" over a gold, own-coloured screen for those seconds.

The other reading: the copy starts at once, so the confirmation line, which says what the claim did
("took Old Crown from bob") and is the only place the player is told, goes, along with the pulse that
shows them where the tile sits.

Which does the owner want? The build is a one-line change either way (`justClaimed == null` in
`PrologueView`'s `copyOf`).
