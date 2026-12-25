---
title: "When all five reminders have gone, say so and offer to restart them"
order: 161
after: next/mutes-that-end-by-themselves.md
---

The rulings, with what lost: DECISIONS "Quieter reminders". The boards named here are on a canvas only the owner can
open (https://claude.ai/artifact/NY4m6J7gxszU54bY2TTxrc), so every string and look you need is written out below.

Once a wait has had its fifth reminder, its row on the Profile shows a line across its full width, under the players, in
place of the orange bell (`QR4-12`): the struck bell at 16px and "Reminders have ended" at `--text-small`, both in
`--color-warning`, and at the right end a secondary button, "Restart reminders". In full, because a bare "Restart" could be
read as restarting the game.

The tap starts the wait's ladder again (the step `mutes-that-end-by-themselves` builds), the first reminder an hour later
under the ordinary titles, and the row goes back to its "Mute" bell. The table's retinue line stops saying "reach them
another way" by itself, since the wait is no longer exhausted.

- **A row can be both ended and muted:** the mute route checks no step, so a Profile opened before the fifth reminder can
  mute after it. It shows "Muted", as `tableBell.ts` already prefers, because the reminders start again when the mute ends.
- The line sits above the row's link, like the bell, so a tap on it never opens the table. Its button names the table to a
  screen reader. A failed tap shows its error in the row, as the bell's does.
- `tableBell.ts` draws the exhausted bell as something you can't press (`setMutedTo: null`); that case goes.
- `RetinueView.svelte`, the comment above `ownRemindersCantReach`, says exhausted is left out because "Profile can't fix
  it". Now it can. The reason is that on your own sheet you are already at the table (DECISIONS, The Help panel).
- **No migration.**
