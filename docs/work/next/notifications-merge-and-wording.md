---
title: "Turn reminders: one push per player across tables, and wording that says something new"
order: 61
after: next/notifications-ladder.md
---

Part of the 2026-12-12 reminder design (private DECISIONS, Notifications, "The reminder design").

- **One push lists every table where it's your move** (*Your move at 2 tables*), with a tag of its own, so a
  player in three tables never gets three ladders' worth of pushes. Archived tables are never listed
  (`next/tables-archive.md`, if it has landed). Where tapping a multi-table push leads wasn't ruled: the profile's
  table list is the obvious target, but say so in the PR. The service worker's focus check compares `payload.url`.
- **Ride-along:** when a push goes to a player, any other table's reminder due within the next three hours goes
  with it and counts as that table's step. A table's first reminder always goes on time. Moving at one table never
  resets another's ladder.
- **Each step says something new:** how long the table has waited and who is waiting. From step 3, "you're the last
  one" when the game waits on several players and the others have acted. Step 5 says it is the last reminder for
  this move. The push still never quotes chat or game text.
- **Measure it:** record which step each wait ended after (totals only, no identities), and count push
  subscriptions the push service reports gone, so the ladder can be tuned from data. Read the totals by querying
  the database by hand or from a log line. Add no endpoint: nothing a crawler can reach may touch the database.
