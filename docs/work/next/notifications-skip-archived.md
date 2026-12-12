---
title: "Pushes: leave archived tables out of the listing, wait reminders and pings"
order: 62
after: next/notifications-merge-and-wording.md
---

Ruled 2026-12-12 (private DECISIONS, Notifications, "Dead tables"): an archived table is never listed in a push.
The profile already lists such tables as archived; the push path doesn't know about them yet.

- Leave archived tables out of the multi-table push listing, the wait reminders (the ride-along included) and pings.
- **Use the one definition, don't write it again:** the `ListGamesWithActivity` query in `db/queries/games.sql`,
  with `model.ArchiveAfterDays` (`model/archive.go`). It takes any set of game ids and returns `archived` per game,
  so call it with the tick's candidate games and drop those rows in Go.
