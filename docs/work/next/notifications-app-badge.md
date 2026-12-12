---
title: "App-icon badge: the number of tables where it's your move"
order: 63
after: next/notifications-merge-and-wording.md
---

Ruled 2026-12-12 (private DECISIONS, Notifications, "The reminder design"). On the installed app, the Badging API
(`navigator.setAppBadge`) shows how many tables are waiting on the player: your move only, never pings or new
things, and never archived tables (the server's one definition of archived, and where to reuse it, are in
`next/notifications-skip-archived.md`; on the profile, `isYourMove` in `lib/tableGroups.ts` already leaves them
out). It is a red badge in the notification-marks sense: only acting clears it.

- The service worker sets it from a count the server computes and carries in each push payload.
- The profile page sets it from the table list it already loads (`listMyTables`). The table page knows only its
  own game, so it doesn't set the total. The badge waits for the next push or profile visit. No new request.
- On iPhone the badge can only change alongside a visible push, so it can lag until the app is opened. That is
  accepted.
