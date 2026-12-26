---
title: "The Notifications section, built around reminders and pings, with Mute for every table"
order: 162
---

The rulings, with what lost: DECISIONS "Quieter reminders". The boards named here are on a canvas only the owner can
open (https://claude.ai/artifact/NY4m6J7gxszU54bY2TTxrc), so every string and look you need is written out below.

## The server half is built

- `POST /api/accounts/me/reminder-mute` takes `{"days": 3, 7 or 21}` or `{"unmute": true}` and answers
  `{"muted_until": <time> | null}`, the mute on every table as it now is.
- `GET /api/accounts/me/tables` has a top-level `muted_until`, that mute while it runs. Each table's
  `reminder_muted_until` is still its own, so the client takes the later of the two.
- A move ends it, the check restarts the reminders when it runs out, "Restart reminders" leaves a muted wait alone and
  answers the table's own mute, and the chip and retinue already say "muted" for it (`handler/mute.go`).

No screen calls the route yet. What follows is the screens.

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
  reach you." and "When it ends, your reminders start again. Making a move at any table ends it early.", and the table
  sheet's 30-day line. Change opens its muted form.
- **While it runs,** a line above "Your tables" on every device (`QR5-16`): the struck bell at 16px, "Reminders muted until
  1 Jan", under it "Pings still reach you" at `--text-small` in secondary text, and a secondary "Unmute" at the right, with
  a thin line above and below. It shows with no tables too. Every waiting row's bell reads "Muted" and opens this mute's
  sheet, even where the table's own mute ends later; its Unmute ends this mute only, and a row whose own mute still runs
  then stays "Muted" and opens its own. "Reminders have ended" gives way to it.

## The client's writes

- One page-wide "a reminder write is out" flag (`lib/muteWrites.ts`): while one is, no other starts.
- An answer for every table also clears `reminder_exhausted` on every table, and is laid over a read sent before it.
- The stored profile (`lib/pageCache.ts`) carries this mute as well as the tables; its patch keeps the copy's age and
  touches only the same account's.

## The account switch goes

- **Whoever has it off stays off.** Keep `accounts.notifications_on`, and read the section as off while it is false.
  Deleting their subscriptions instead would leave the browser subscribed, and the page reading "On" (`push.ts` asks the
  browser, not the server).
- **Every way of turning notifications on sets it true,** in the statement that saves the subscription
  (`UpsertPushSubscription`, behind `CreatePushSubscription`), which then locks the account row only when it was off. Both callers of `enablePush` run only
  on a tap: the Profile and `enablePushFromLobby` (`LobbyView.svelte`), which today subscribes a device whose account
  switch is off, gets the player nothing, and would have no switch left to explain it. `enablePush` returns only the push
  state, so after "Turn both on" set the page's own `me.notifications_on` to true as well, or the section goes on reading
  "Off".
- "Turn both on" calls `enablePush` itself, not `togglePush`, which would call `disablePush` for a subscribed browser
  whose account is off.
- `PATCH /api/accounts/me` stops taking `notifications_on`. An old tab that sends it is refused, not ignored, with 400
  "Notifications are on or off per device now. Reload the page." (`json.Unmarshal` ignores unknown fields, so it takes an
  explicit check.)
- "Reminders off — reach them another way" is the table's line for a player with no device on, replacing "No device set up
  for reminders".

## For the PR

Reverting it alone leaves the server honouring mutes with no screen to see or end one. Its body says how to clear them
(`accounts.muted_until` back to NULL, by the owner).
