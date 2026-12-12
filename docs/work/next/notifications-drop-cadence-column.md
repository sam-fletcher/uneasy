---
title: "Drop accounts.notify_cadence_hours and the old notification fields"
order: 65
---

The five-reminder ladder replaced the per-account cadence with `accounts.notifications_on` (migration 080). The old
column and its API field were kept so that a deploy rolls over cleanly: the old server read the column while the new
one started, and a profile tab left open on the old build still reads and writes the field.

Once that build has been live for a while:

- a migration drops `accounts.notify_cadence_hours`;
- `UpdateAccountNotifications` (`db/queries/accounts.sql`) stops writing it;
- the account JSON stops returning `notify_cadence_hours` (`legacyCadenceHours`, `handler/accounts.go`), and
  `PATCH /api/accounts/me` stops accepting it.

Squawk's `ban-drop-column` will ask for an ignore comment saying why it is safe.
