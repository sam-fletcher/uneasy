---
title: "A Notifications-are-off line at the top of the Profile, and a lost subscription is reported"
order: 42
after: next/notification-steps-to-skim.md
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md). Board
https://claude.ai/artifact/5iMnobCaYoE1kADmCbdek5#artboard-NH2-30.

**What the server answers.** `GET /api/accounts/me` gains `push_devices`: for each endpoint in `push_subscriptions` that belongs to the
account, the SHA-256 of its UTF-8 bytes in lowercase hex (a hash, since an endpoint is an address to push to). Opening a page sends no new request, and the handler gains one query. `POST` and `DELETE /api/push-subscriptions` answer
with the same list and `notifications_on`, so a page never works either out for itself: turning this phone off may leave a laptop on.

**Two facts come from it,** each in one function that every screen uses:

- **The account can be reached:** `notifications_on`, and the list isn't empty. The test behind "Reminders off — reach them another way" (`reminderState`, `handler/player_activity.go`).
- **This browser is on:** it holds a subscription, permission is granted, `notifications_on`, and its endpoint's hash is in the list. Today the list isn't asked, so after another account
  turns notifications on in a shared browser, the first account still reads On there and gets nothing. Such a browser now reads Off, with "Turn both on". The Profile, the lobby's
  row and the table's "Ping me" row all use it.

Neither is drawn from a stored copy of the account: wait for the server's answer, as the section waits for the browser now.

**Keeping the list fresh.** The browser is re-read on every return to a page, the account only once per load. So a player who turns notifications on in the Android app and goes back to an open
Chrome tab would read Off there until a reload. Ask for the account again:

- on any of these screens, when a read of the browser finds a subscription the list lacks: once per endpoint, so a taken-over browser doesn't ask in a loop;
- on return to the Profile, with the tables' own re-read and its debounce.

**When the server's answer is missing.** If the account can't be read (failed, or no answer within the 4 seconds the browser is allowed (`READ_LIMIT_MS` in `lib/pushReads.ts`)), or the answer has no `push_devices` (a server rolled back), the list is
unknown, which is not the same as empty. Then this browser is on or off as it is judged today, without the list; there is no line; and the bells are as today. The section is never left blank. The next
return to the page asks again, and an answer that arrives late is used. If a re-read fails, the last answer stands.

**The line.** Above "Your tables", where `EveryMutedLine` sits: a tap row with the struck bell and "Notifications are off" in warning orange, and the arrow. It goes to the Notifications
section on the same page and takes the focus there. No button.

- It shows when the account can't be reached. A phone that is off while a laptop is on shows no line, and its section reads Off.
- While it shows, no table row has a bell, "Muted" or "Reminders have ended" (`lib/tableBell.ts`), and the "Reminders muted until…" line gives way to it.
- **A server without push keys** (`vapid_public_key` empty; most dev and e2e servers) shows no line and keeps today's bells, and the section still says "Push isn't configured on this server yet."
  So bell tests there pass as they are. A spec that fakes a key (`profile_reminders.spec.ts`, `lost_connection.spec.ts`) must fake `push_devices` too, matching the subscription it fakes.
  Set both in any spec that looks at a bell, rather than trust the server's environment.

**A lost subscription.** On Android 13 and later, opening the newly installed app ends the browser's subscription, and clearing a permission does the same anywhere. The server only
learns when a push fails.

- A page remembers the endpoint and the account's id in `localStorage` (which the installed Android app shares with Chrome) at two moments: just before the `POST` that saves it, since the server may keep a row whose answer
  never arrived; and whenever the server's list shows this browser is on, so that someone who is on already is covered too.
- On every read of the push state, not only the first (Chrome applies the app's setting a moment after launch), and never while a change to the device is out: if the remembered endpoint can no longer receive (no subscription, a different one, or
  permission not granted), the page sends `DELETE` for it, and forgets it once that succeeds. One such request at a time. The answer brings the line.
- Only for the same account: signed out, or signed in as someone else, it does nothing and keeps what it remembers.
- **Nothing is ever saved without a tap.** A browser holding a subscription the server doesn't have reads Off. `UpsertPushSubscription` turns the account on, which only the player may do.
- `disablePush` forgets the endpoint only once its `DELETE` has succeeded; if that fails, the next read sends it again.
- Whether to count these beside `subscription_gone` in `notification_stats`, under a name of their own, is the builder's choice.

**Done when** unit tests cover this browser on, off, taken over by another account, and the remembered endpoint gone, replaced, blocked, failing to delete and another account's, a save whose answer is lost, a stale list asked for once, and an unknown list; integration tests cover the
list for no device, one, two and the old switch off, and the two routes' answers; and a browser test shows the line, the rows without bells, the jump, and one device of two turned off with no line.
