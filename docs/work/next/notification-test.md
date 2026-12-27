---
title: "Not getting them? A test notification, and one sent when notifications are turned on"
order: 44
after: next/install-button.md
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md). Canvas
https://claude.ai/artifact/5iMnobCaYoE1kADmCbdek5: `NH2-40` opened, `NH2-41` arrived, `NH2-42` No, `NH2-43` Yes, `NH2-44` lost.
Needs `notifications-off-line` for what the routes answer. Shares `NotificationsSection.svelte`, `LobbyView.svelte`,
`lib/push.ts` and `lib/pushDevices.ts` with `install-button`: one after the other.

**The row:** a `HelpDisclosure` titled "Not getting them?" under Pings, only when this browser is on. Buttons at the right, all secondary.

| State | Words | Buttons |
|---|---|---|
| Opened | Send one to this device | Send a test |
| It reached the browser | It got here. Did you see it? | No · Yes |
| Yes | ✓ This device works. / Nothing comes in the first hour of your move, within an hour of using that table, or from 11pm to 8am. Reminders don't come from a table you've muted. | |
| No | Something on your <iPhone, phone, computer> may be hiding it. Check: the list below. Checked? | Send another |
| 20 seconds and nothing | ⚠ It hasn't got here. / Set this device up again | Try again |
| Sixth in an hour | You've sent five this hour. Try again later. | |

**The No list** (bulleted, the drawing of the steps list; each a gold path and a line under it):

- iPhone app: [bell] *Settings › Notifications › Uneasy*, "Allowed, with an alert ticked" ([Apple](https://support.apple.com/en-us/guide/iphone/iph7c3d96bab/ios));
  [moon] *Settings › Focus*, "If one is on, it lets Uneasy through" ([Apple](https://support.apple.com/guide/iphone/iph21d43af5b/ios)).
- Android: [bell] *Settings › Notifications › App notifications*, "Uneasy is on" in the installed app, "Your browser is on" otherwise
  ([Google](https://support.google.com/android/answer/9079661)); [moon] *Do Not Disturb*, "Off" ([Google](https://support.google.com/android/answer/9069335)).
- Mac: [bell] *System Settings › Notifications*, "Your browser is allowed" ([Apple](https://support.apple.com/guide/mac-help/mh40583/mac)); [moon] *Focus*, "Off".
- Windows: [bell] *Settings › System › Notifications*, "Your browser is on"; [moon] *Do not disturb*, "Off".
- Any other computer: "Check your computer's own notification settings."

**Two pushes, sent at once, that no wait or ping causes:**

| | Test | Turned on |
|---|---|---|
| Sent by | a new signed-in route: one endpoint of the account's own, never another's, and an id the page made | `POST /api/push-subscriptions`, after it has answered |
| When | each "Send a test", "Send another", "Try again" | each time a player turns notifications on, on a device the server already held too. That route is only ever called by a tap |
| Title | Test notification | Notifications are on |
| Body | This device can hear from your tables. | none |
| `tag` | `test` | `turned-on` |
| `url` | `/profile` | `/profile` |

- Neither uses a table's tag or `tables`, which would replace a real reminder on the screen. Neither touches a ladder, a wait or `last_sent_at`, so the table never reads "Notified just now".
- Both ignore quiet hours, mutes and "used that table in the last hour": the player is there, and asked.
- Both leave the app-icon badge alone. `pushPayload.Badge` is always sent today and 0 clears the icon, so it must be left out of these two; the service worker already reads an absent one as "no change".
- Send with `sendPushFunc`, and prune on 404 or 410 as `deliverPush` does. A test whose subscription is gone says so in its answer, and the page goes straight to the lost state. A failed "Notifications are on" never fails the save,
  and it goes out after the save has been answered, on a context of its own: a slow push service would otherwise hold the button for up to ten seconds (`pushPostTimeout`).
- **Five tests an hour per account,** counted in the database as `handler/render_crash.go` does (its own number is ten). That needs a migration: a small table of account and time. The turned-on push doesn't count.
- A tap on a notification looks for an open page by its full address (`notificationclick` in `service-worker/index.ts`), so a player at `/profile#notifications` who taps the test, whose `url` is `/profile`, gets a second Profile. Match on the path, and test it.

**Try again** sends one push, the test. In the tap: unsubscribe, subscribe, then one `POST` that carries the new subscription, the old endpoint to delete with it (the account's own only), and the test's id, which sends
the test in place of "Notifications are on". It counts towards the five; past them the device is still saved, and the page says so with the limit's words. Permission is already granted, so it isn't asked again.
It goes through `pushDevices.change` and `write` (`lib/pushDevices.ts`). The old endpoint must also be forgotten there, which a save doesn't do (it only remembers), or the next read sends a needless `DELETE`.

**Knowing it arrived.** The payload carries the test's id. Once the service worker has shown it, it posts that id to the site's open pages, and the page waits for its latest one. A late arrival, after "It hasn't got here",
moves the page on to "It got here. Did you see it?" as long as "Try again" hasn't been tapped; an older id is ignored. A service worker from before this change posts nothing, which reads as lost.

**Done when** integration tests cover another account's endpoint, the limit, a gone subscription, an untouched ladder and badge, a turn-on on a device already held, and Try again sending one push and dropping the old endpoint; unit tests
cover the page's states, a late id and an old one; a browser test walks Yes, No and lost with a faked worker message; and one real push in desktop Chrome has been seen to arrive.
