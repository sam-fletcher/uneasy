---
title: "An Install button, beside Turn on, where the browser offers it"
order: 43
after: next/notifications-off-line.md
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md). Canvas
https://claude.ai/artifact/5iMnobCaYoE1kADmCbdek5: `NH3-10`, `NH3-11` the lobby, `NH3-20`, `NH3-21` the Profile.

A row "Play on the app" with a secondary "Install" at the right. On Android its second line is "Turn on notifications
there too."; on a computer it has none.

- **Where:** in the Profile's Notifications section, directly under the Turn on row, or alone at the top once notifications are on; in the
  lobby's notification row, under Turn on, and still there once they are on. Never instead of Turn on.
- **Never while notifications are blocked:** only the steps show, since Install fixes nothing there (the session's default, put to the owner in the PR).
- **When:** only while the browser offers it. Chrome and others built on it fire `beforeinstallprompt`
  ([web.dev](https://web.dev/learn/pwa/installation-prompt)); Firefox and Safari show no row. Inside the installed app there is none.
- Listen from the root layout, since the event can fire before the Profile is drawn; keep it in one small module both screens read. `preventDefault()` also
  holds back Chrome's own install banner, which the owner's phone showed over the Profile: that is wanted. Never call `prompt()` except from a tap.
- An event can be used once. After `appinstalled`, hide the row; after a dismissal, hide it until the browser offers again (the session's choice).
- Two things to look at in a real Chrome: the row must not make the page jump when the event arrives late, and the manifest has no `id`, which
  decides what counts as the same app: say in the PR whether to add one now, before many people install.

It waits for `notifications-off-line` because installing on Android ends the browser's subscription, which that item reports. It shares `NotificationsSection.svelte`,
`LobbyView.svelte` and `lib/push.ts` with `notification-test`: one after the other.

**Done when** a unit test covers offered, used, dismissed, installed and blocked, and a browser test with a faked event shows the row in both places and none without it.
