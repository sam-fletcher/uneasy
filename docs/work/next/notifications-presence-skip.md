---
title: "Turn reminders: skip any reminder or ping if the player used the table in the last hour"
order: 62
after: next/notifications-merge-and-wording.md
---

Part of the 2026-12-12 reminder design (private DECISIONS, Notifications, "The reminder design"). It comes after the
merge item because both change the send path in `handler/push_notifications.go`.

**Rule:** a reminder or ping due for a player who used that table in the last hour is skipped, and a skipped
reminder counts as sent. The ladder moves on, but the retinue's *Reminded …* line still dates from the last push
that actually went. "Used" means opening the table, or a tap, click, keypress or scroll while its tab is visible.
Mouse movement alone doesn't count, and an open socket never does.

**How, with no round trip and no database write:**
- The table page tracks visibility and input locally. While there is input, it sends a tiny "used" message over
  the table's existing WebSocket (inbound commands go through `handleCommand` in `hub/hub.go`), at most once every
  five minutes. Nothing waits on a reply.
- The hub keeps "last used" per player and table in memory, and keeps it after the page closes.
  `RunNotificationTick` doesn't take the hub today: wire `hub.Manager` through `notifyTicker` in
  `cmd/server/main.go`, and have the tick ask the hub, not the database.
- **A reconnect is not use.** After a deploy, a page that reconnects sends the time of its last input, and sends
  nothing if there was none in the last hour. Never "used now": otherwise every idle tab left open overnight would
  count as used after a morning deploy, and skip the morning's reminders.
- After a deploy wipes memory, fall back on `players.last_active_at`, which is written on mount and when the tab
  becomes visible. It's throttled to one write an hour, so the fallback can miss a visit up to an hour old. That
  only ever errs toward sending, which is fine.

Check: a tab left visible but untouched must stop counting an hour after its last input (the "left the game open
overnight" case), across a deploy too.
