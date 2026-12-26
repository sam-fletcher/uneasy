---
title: "Mute every table, and a Notifications section built around reminders and pings"
order: 162
after: next/restart-ended-reminders.md
---

The rulings, with what lost: DECISIONS "Quieter reminders". The boards named here are on a canvas only the owner can
open (https://claude.ai/artifact/NY4m6J7gxszU54bY2TTxrc), so every string and look you need is written out below.

## The Notifications section (`routes/profile/+page.svelte`)

Both present hints go: "If a table is waiting on you, we'll remind you…" above the rows, and "Reminders apply to your
whole account; …" below them. So do the grey labels "Your account" and "This device".

| | On (`QR5-10`) | Every table muted (`QR5-12`) | Off on this device (`QR5-13`) |
|---|---|---|---|
| Row 1 | Reminders: On | Reminders: Muted until 1 Jan | Reminders: Off |
| its button | Mute | Change | none |
| Row 2 | Pings: On | Pings: On | Pings: Off |
| Below | Turn off both on this device | the same | Turn both on for this device |

- Under row 1, always: "When a table is waiting on you. After an hour, then less often over a week, never between 11pm and
  8am." Under row 2: "When someone @mentions you in chat." Both at `--text-small` in secondary text. A line under each row.
- Mute and Change are secondary buttons at the row's right end. "Turn off both on this device" is the quiet look
  (DECISIONS, The square buttons): secondary-grey underlined words, no box, 44px tall. It joins `actionButton.css`, its
  variant guard, `docs/style/components/recipes.md` and `/dev/styleguide`. "Turn both on for this device" is a main button.
- "Muted until 1 Jan" has no weekday: with the bell in front, "Fri" wraps it at 375px.
- The bottom button is left-aligned in both states, and a bell at 16px stands before
  "Reminders", struck when muted or off, and nowhere else in the section.
- A browser that can't do push, an iPhone without the app on its home screen and a blocked permission keep their present
  words, in place of the bottom button, with both rows "Off".
- **A device that is off offers no Mute,** even when another device is on. It still shows the line at the top, below.
- `/profile#notifications` is linked from the table and the retinue; keep the heading's id.

## Muting every table

- **The sheet** is the bell's (`components/profile/MuteSheet.svelte`, which takes its title, sentence and small print),
  with these words (`QR5-17`): "At every table. It stays your move where it is, and pings still
  reach you." and "When it ends, your reminders start again. Making a move at any table ends it early." Change opens its
  muted form.
- **While it runs,** a line above "Your tables" on every device (`QR5-16`): the struck bell at 16px, "Reminders muted until
  1 Jan", under it "Pings still reach you" at `--text-small` in secondary text, and a secondary "Unmute" at the right, with
  a thin line above and below. Every waiting row's bell reads "Muted" and opens this mute's sheet. The table sees what a
  table's own mute shows. "Reminders have ended" gives way to it.
- It covers waits that begin while it runs. With a table's own mute running too, the later end counts.
- **When it ends,** every table waiting on the player starts its ladder again, in one push if it ran out. A wait whose five
  reminders had gone starts again with the others.
- **A move at any table ends it,** and leaves other tables' own mutes running. A move ends a mute in two places, and
  both need this one: `EndMuteOnMove` (`handler/move_ends_mute.go`), and the posts route for an in-character scene line
  (`lineInTurnScene`, `handler/posts.go`), since chat is exempt from the first. Both act on the caller's seat, which
  carries only the table's own mute, so the account's end time has to reach them too. Not through a wait ending in the
  30-minute check: that misses a turn taken and handed back between two checks, and counts a wait someone else ended.

## The account switch goes

- **Whoever has it off stays off.** Keep `accounts.notifications_on`, and read the section as off while it is false.
  Deleting their subscriptions instead would leave the browser subscribed, and the page reading "On" (`push.ts` asks the
  browser, not the server).
- **Every way of turning notifications on sets it true,** in the statement that saves the subscription
  (`CreatePushSubscription`). Both callers of `enablePush` run only on a tap: the Profile and `enablePushFromLobby`
  (`LobbyView.svelte`), which today subscribes a device whose account switch is off, gets the player nothing, and would
  have no switch left to explain it. `enablePush` returns only the push state, so after "Turn both on" set the page's own
  `me.notifications_on` to true as well, or the section goes on reading "Off".
- `PATCH /api/accounts/me` stops taking `notifications_on`. An old tab that sends it is refused, not ignored.
- "Reminders off — reach them another way" is the table's line for a player with no device on, replacing "No device set up
  for reminders".

## Where a table's mute is read

A table's own mute is `players.muted_until`, on the seat, and needs no wait (`handler/mute.go`). Every query that reads it
has to take the later of it and the account's: `ListNotificationWaits`, `ListReminderStateByAccount`,
`AdvancePendingNotifications`, `EndSeatMute` and `RestartEndedReminders` (`db/queries/notifications.sql`), and
`ListPlayerActivityByGame`
(`db/queries/players.sql`). The Profile's list takes it from the seat rows (`handler/accounts.go`, `runningMute`).
`GREATEST` ignores a NULL, so it is that expression for reading. `AdvancePendingNotifications` and `EndSeatMute` also
match the exact value they read and then clear it, so there the two mutes are matched and cleared separately.
`muted_until` is kept out of every payload (`sqlc.yaml`,
`json:"-"`); give the account's the same.

## Migration

An end time for the mute on `accounts`. There is nothing running to convert: a table's own mute stays its own.
