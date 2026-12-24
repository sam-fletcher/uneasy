---
title: "A muted wait says \"Reminders muted\", and a ping over 7 days old is never pushed"
order: 349
---

Two rulings of 2026-12-24 (DECISIONS, Notifications, "The reminder design"):

- **"Reminders muted"**, plain, on a stalled player's retinue when the wait is muted and a reminder would otherwise be
  coming: in place of "Reminder due in ~40m" and "Reminders on". The server sends the wait's state without the mute
  (`reminderState`, `handler/player_activity.go`), and the words are in `lib/playerActivity.ts`. The comments in
  `handler/player_activity.go` and `model/player_activity.go` point at a question file that is now answered: replace them
  with the rule.
  - *Which line wins (the session's reading, not ruled):* notifications off, no device and "reach them another way" all
    win over the mute, as they come first in `reminderState` today. Each is true with or without the mute, and tells the
    table more.
  - *After a reminder has gone out (the session's extension, not ruled):* the line still says when, then the mute:
    "Notified 8h ago · reminders muted".
- **The 7-day limit** on a ping, counted from when it was written (`post_mentions.created_at`). One past it is claimed as
  sent and never pushed, as a ping on an archived table is (`listDuePings`, `handler/push_notifications.go`). It stays
  unread in the app. `ListDueMentions` (`db/queries/notifications.sql`) doesn't return the time, so the query changes
  too. No migration.
