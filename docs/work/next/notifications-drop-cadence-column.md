---
title: "Drop accounts.notify_cadence_hours and the old notification fields"
order: 65
---

**Ready (checked 2026-12-24):** the ladder went live on 2026-12-12, so tabs still on the old build are unlikely.
Do it in one PR with [the other clean-up](prologue-drop-committed-hearts-tables.md): each is a migration that drops something, a one-way door.

The five-reminder ladder replaced the per-account cadence with `accounts.notifications_on` (migration 080). The old
column and its API field were kept so that a deploy rolls over cleanly: the old server read the column while the new
one started, and a profile tab left open on the old build still reads and writes the field.

Once that build has been live for a while:

- a migration drops `accounts.notify_cadence_hours`;
- `UpdateAccountNotifications` (`db/queries/accounts.sql`) stops writing it;
- the account JSON stops returning `notify_cadence_hours` (`legacyCadenceHours`, `handler/accounts.go`), and
  `PATCH /api/accounts/me` stops accepting it.

Squawk's `ban-drop-column` will ask for an ignore comment saying why it is safe.
