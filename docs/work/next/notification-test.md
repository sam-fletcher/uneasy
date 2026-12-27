---
title: "Not getting them? The Profile's row that sends a test notification (screens; the server and worker are built)"
order: 44
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md). Canvas
https://claude.ai/artifact/5iMnobCaYoE1kADmCbdek5: `NH2-40` opened, `NH2-41` arrived, `NH2-42` No, `NH2-43` Yes, `NH2-44` lost.
Touches `NotificationsSection.svelte`, `LobbyView.svelte`, `lib/push.ts` and `lib/pushDevices.ts`.

**Built already:** the test route, "Notifications are on", the save's "Try again" fields, five an hour, the service worker's
message, and a tap on a notification focusing any page at its path (`handler/push_at_once.go`, `lib/pushReceived.ts`). Left: the
screens and the page's side.

**The row:** a `HelpDisclosure` titled "Not getting them?" under Pings, only when this browser is on. Buttons at the right, all secondary.

| State | Words | Buttons |
|---|---|---|
| Opened | Send one to this device | Send a test |
| It reached the browser | It got here. Did you see it? | No · Yes |
| Yes | ✓ This device works. / Nothing comes in the first hour of your move, within an hour of using that table, or from 11pm to 8am. Reminders don't come from a table you've muted. | |
| No | Something on your <iPhone, phone, computer> may be hiding it. Check: the list below. Checked? | Send another |
| 20 seconds and nothing | ⚠ It hasn't got here. / Set this device up again | Try again |
| Sixth in an hour | You've sent five this hour. Try again later. | |
| It couldn't be sent (owner, 2026-12-26) | Couldn't send it. Try again in a moment. | Send another |

Not "Try again" for a send that failed: that would unsubscribe a device that works.

**The No list** (bulleted, the drawing of the steps list; each a gold path and a line under it). `shared/StepList.svelte` draws
the steps list and `shared/StepGlyph.svelte` its icons, but that list is numbered with one line each, where this one is bulleted
with a second line, and there is no moon icon yet:

- iPhone app: [bell] *Settings › Notifications › Uneasy*, "Allowed, with an alert ticked" ([Apple](https://support.apple.com/en-us/guide/iphone/iph7c3d96bab/ios));
  [moon] *Settings › Focus*, "If one is on, it lets Uneasy through" ([Apple](https://support.apple.com/guide/iphone/iph21d43af5b/ios)).
- Android: [bell] *Settings › Notifications › App notifications*, "Uneasy is on" in the installed app, "Your browser is on" otherwise
  ([Google](https://support.google.com/android/answer/9079661)); [moon] *Do Not Disturb*, "Off" ([Google](https://support.google.com/android/answer/9069335)).
- Mac: [bell] *System Settings › Notifications*, "Your browser is allowed" ([Apple](https://support.apple.com/guide/mac-help/mh40583/mac)); [moon] *Focus*, "Off".
- Windows: [bell] *Settings › System › Notifications*, "Your browser is on"; [moon] *Do not disturb*, "Off".
- Any other computer: "Check your computer's own notification settings."

**"Send a test" and "Send another"** call `POST /api/push-subscriptions/test`:

```json
{"endpoint": "<this device's>", "test_id": "<1 to 64 characters, new each time>"}
```

It answers 200 `{"result": …}` for every outcome (400 for a bad body, 401 signed out, 500 if the server couldn't read or
count). A server from before this change answers 404 or 405.

| `result` | Means | The row |
|---|---|---|
| `sent` | the push service took it | wait for the worker's message |
| `gone` | the service no longer knows the device; its row is deleted. The answer also carries `id`, `notifications_on`, `push_devices`, for `pushDevices` | straight to lost |
| `unknown_device` | no device of this account has that endpoint | lost |
| `limited` | five tests already this hour; nothing sent | "You've sent five this hour. Try again later." |
| `failed` | the service refused it or couldn't be reached, or said "gone" of a device saved in the last minute, which is kept; it still counts towards the five | "Couldn't send it. Try again in a moment.", "Send another" |
| `unavailable` | the server has no push keys | no words: no browser reads on there |

**Keep the row while a test is under way or lost.** After `gone`, the answer's `push_devices` no longer holds this device, so the
browser reads off, and the row, which shows only when this browser is on, would vanish with "Try again" in it.

**Try again** shows one notification, the test. In the tap: unsubscribe, subscribe, then one `POST /api/push-subscriptions`:

```json
{"endpoint": "<new>", "keys": {"p256dh": "…", "auth": "…"}, "old_endpoint": "<old>", "test_id": "<new id>"}
```

201 as today (`subscription`, `id`, `notifications_on`, `push_devices`) plus `"test": "sending" | "limited" | "unavailable"`, present
only when `test_id` was sent. The old device is deleted with the save (this account's only) and both succeed or fail together.
`limited` means saved, nothing sent: say the limit's words. Permission is already granted, so it isn't asked again. It goes through
`pushDevices.change` and `write` (`lib/pushDevices.ts`). The old endpoint must also be forgotten there, which a save doesn't do
(it only remembers), or the next read sends a needless `DELETE`.

**Don't call the test route straight after subscribing** to get the same effect: send `test_id` with the save. The push service
may not know a subscription for a moment after it is made; the save sends again for that, and the route doesn't.

**"Try again" can take about 14 seconds to be heard.** The save's push goes 3 seconds after the answer, and again at about 8 and
13 while the push service says it doesn't know the new subscription (about 1 save in 5 in desktop Chrome, 2026-12-26). After
three refusals nothing more is sent, and the page reads lost. A second save of the same device stops the first one's remaining sends, so
its `test_id` may never come back.

**Knowing it arrived.** Once the service worker has shown a test, it posts to every open page of the site
(`navigator.serviceWorker.addEventListener('message', …)`; the type is `PushTestShown` in `lib/pushReceived.ts`):

```json
{"type": "push-test-shown", "test_id": "…"}
```

The page waits for its latest id. The 20 seconds start from the test route's answer, and for "Try again" from the save's. The
message can come before the route's answer does, so listen before asking. A late arrival, after "It hasn't got here", moves the page on to "It got here. Did you see
it?" as long as "Try again" hasn't been tapped; an older id is ignored. A service worker from before this change posts nothing,
which reads as lost. In desktop Chrome a save's push arrived about 3, 8 or 13 seconds after the answer (whichever send was
taken), and a test to an established subscription in under a second. The slowest seen took 11 seconds after it was sent (a
first push to a fresh profile); the late arrival above covers that.

**Done when** unit tests cover the page's states, a late id and an old one, a browser test walks Yes, No and lost with a
faked worker message, and one real push in desktop Chrome has been seen to arrive.
