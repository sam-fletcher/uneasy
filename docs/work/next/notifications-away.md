---
title: "\"Away until…\" and mutes that end by themselves (needs a short design pass first)"
order: 160
---

Approved 2026-12-12 as a follow-up that doesn't block the rest, and widened by the owner on 2026-12-24 (DECISIONS,
Notifications, "The reminder design").

- **Away until…**: a button in the Profile's Notifications section, beside "Turn off": pause all reminders and pings
  until a chosen date, or "until I'm back". It is also the "mute all tables temporarily" the owner asked for on
  2026-12-24: one feature, not two. The table sees *Away until Fri* on the player's chip and retinue (plain, not a
  warning). It ends by itself on the date, or at the player's next move. Nothing in the game changes: no skip, no
  stand-in.
- **Every mute is timed and ends by itself** (the ruling): a table's bell asks for how long. The mute ends then, or when
  the player moves, and the reminders that were left carry on. Pings still get through. Today the mute is a yes or no on
  the wait's row (`pending_notifications.muted`), so this needs a migration. *Proposals for the design pass, not
  ruled:* the lengths (a day, 3 days or a week) and the table's words (*Reminders muted until Fri*).
- **The bell is easy to miss**: an icon with no words, on the Profile only. One player switched notifications off
  instead of using it.

Needs a short design pass first: the chip's room for the words at 375px, what the date picker offers, how the bell asks
for a length of time and which lengths it offers, what the table reads while one runs, and how a player who wants less noise finds the bell or "Away until…" before "Turn off".

[The muted line's words](notifications-muted-line-and-ping-age.md) are a smaller build and don't wait for this.
