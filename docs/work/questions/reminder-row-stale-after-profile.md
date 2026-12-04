---
title: "Should the own-retinue reminder row refresh when a player comes back from Profile?"
checked: "Rulings and decisions on presence and reminders (notifications and presence) read, and the table page's snapshot behaviour (pageCache). Nothing settles whether returning from Profile should refetch the table's activity. The brief said to note the behaviour and not fix it."
---

After turning reminders on in Profile and going Back to the table, the own-retinue reminder row still shows
the state from before, until the table re-fetches. The table page restores its snapshot (`pageCache`), so
`playerActivity` is what it was. In a check, cadence changed from Off to "Every hour" (state `no_device`), and
the row still said "Reminders are off" until a reload. Adding a device for the account did not remove the
row either until a reload.

The row does go away after a reload. Should returning from Profile (or a device change) refetch the table's
activity, or is a reload acceptable?
