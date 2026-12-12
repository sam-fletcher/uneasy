---
title: "Profile: tables with no move or chat post in 30 days go under FINISHED / ARCHIVED"
order: 64
after: next/notifications-ladder.md
---

Ruled 2026-12-12 (private DECISIONS, Notifications, "Dead tables"). It comes after the ladder because both edit the
profile page and the push send path.

- **Alive** = any player made a move or posted in chat in the last 30 days. Visits and notifications don't count.
- An inactive table is listed in the profile's finished group, renamed **FINISHED / ARCHIVED**. Its row reads
  *Inactive since 3 Nov*, so it isn't mistaken for a finished game. Lobbies that never started count too.
- Nothing in the game changes. The table opens as normal, and the waiting marks inside it are unchanged. It returns
  to the active list the moment anyone moves or posts. Archiving sends nothing.
- Archived tables are left out of reminder pushes, the app-icon badge, and the profile's "your move" marks. That
  also means a months-old unread ping on a dead table never fires, which bears on `questions/ping-age-cap.md`.
- **The server decides `archived`.** `GET /api/accounts/me/tables` (handler `ListMyTables`) sends an `archived`
  boolean, plus the date for display only. The client never compares dates against 30 days.
- **The date** = the `created_at` of the table's latest post in `scene_posts`. Every state change posts to the action
  log (the work-session house rule), the Prologue and Shake-Up included, and chat posts share the feed, so the
  latest post *is* the last move or chat post. Nothing new is stored and the tick isn't involved. A lobby nobody
  has started posts nothing, so fall back on the game's `created_at`. `scene_posts` is indexed on `(game_id, id)`,
  so the latest post per game is cheap to read.
- The profile reads the date in a query it already runs, so no new round trip: fold it into the per-table batch
  `ListMyTables` already makes (`CountUnreadPostsByAccount` already scans `scene_posts` per table).
