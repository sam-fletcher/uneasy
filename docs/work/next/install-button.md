---
title: "An Install button, beside Turn on, where the browser offers it"
order: 43
after: next/notifications-off-line.md
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md). Canvas
https://claude.ai/artifact/5iMnobCaYoE1kADmCbdek5: `NH3-10`, `NH3-11` the lobby, `NH3-20`, `NH3-21` the Profile, `NH3-31`, `NH3-32` both when blocked.

A row "Play on the app" with a secondary "Install" at the right. On Android its second line is "Turn on notifications
there too."; on a computer it has none.

- **Where:** in the Profile's Notifications section, directly under the Turn on row, or alone at the top once notifications are on; in the
  lobby's notification row, under Turn on, and still there once they are on. Never instead of Turn on.
- **Blocked in Chrome on Android** (told as in `notification-steps-to-skim`, in the browser and not the installed app), while the browser offers installing: the warning says "Notifications are blocked.", then this row with "Install" as the main button, then "Or allow them in this browser:" and the steps.
  Not offered, or once it is installed, the blocked screen is the steps alone, as that item draws it. The owner tried this on Android: the app could ask again, and the open tab followed by itself.
- **Blocked anywhere else:** the steps, and no Install (the session's choice).
- **When:** only while the browser offers it. Chrome and others built on it fire `beforeinstallprompt`
  ([web.dev](https://web.dev/learn/pwa/installation-prompt)); Firefox and Safari show no row. Inside the installed app there is none.
- Listen from the root layout, since the event can fire before the Profile is drawn; keep it in one small module both screens read. `preventDefault()` also
  holds back Chrome's own install banner, which the owner's phone showed over the Profile: that is wanted. Never call `prompt()` except from a tap.
- An event can be used once. After `appinstalled`, hide the row; after a dismissal, hide it until the browser offers again (the session's choice).
- Two things to look at in a real Chrome: the row must not make the page jump when the event arrives late, and the manifest has no `id`, which
  decides what counts as the same app: say in the PR whether to add one now, before many people install.

It waits for `notifications-off-line` because installing on Android ends the browser's subscription, which that item reports. It shares `NotificationsSection.svelte`,
`LobbyView.svelte` and `lib/push.ts` with `notification-test`: one after the other.

**Done when** a unit test covers offered, used, dismissed, installed, blocked on Android Chrome and blocked elsewhere, and a browser test with a faked event shows the row in both places and none without it.
