---
title: "Host Festivity: a waiting player sees \"(you)\" beside someone else's name"
order: 347
---

At a festivity, a player waiting on a guest sees that guest's screen as a greyed copy, and the guest list in the
copy marks the **guest** as "(you)": bob reads "carol (you)".

`GuestList.svelte` compares each guest with `ctx.currentPlayerID`, which inside a copy is the watched player
(`lib/plans/copyContext.ts`). "(you)" is about who is reading, so it wants `ctx.viewerID ?? ctx.currentPlayerID`.
Look for other lines in the copy that call the watched player "you" while there.

Done when a render test of the list inside a copy shows "(you)" beside the viewer only.

Seen on an iPhone simulator while checking the roll's sheet (2026-12-27).
