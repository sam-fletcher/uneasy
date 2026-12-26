---
title: "Every push shows a notification, even when its page is in front"
order: 40
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md), "Every push shows a notification".

`receivePush` (`frontend/src/lib/pushReceived.ts`) returns without `showNotification` when a window at the
push's own address is focused. Safari counts that as a silent push and ends the site's subscriptions after
three ([WebKit](https://webkit.org/blog/12945/meet-web-push/); the count, `maxSilentPushCount`, is in
`Source/WebKit/Shared/WebPushDaemonConstants.h`). A push that lists several tables opens `/profile`, so a player who
keeps the Profile in front can be cut off, and nothing tells them.

- Always call `showNotification`, after the badge as now (`setBadge` never throws).
- Drop `clients` from `PushWorker` if nothing else uses it.
- **Done when** a unit test shows a push at a focused page is shown, and fails with the old code. Search the
  docs and comments for the old behaviour ("already focused", "looking at").

Small and independent. Land it before `notification-test`, whose test push would vanish on a focused Profile.
