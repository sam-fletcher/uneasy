---
title: "An Install button beside Turn on, and first when Android Chrome is blocked"
order: 43
after: next/notifications-off-line.md
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md). Canvas
https://claude.ai/artifact/5iMnobCaYoE1kADmCbdek5: `NH3-10`, `NH3-11` the lobby, `NH3-20`, `NH3-21` the Profile, `NH3-31`, `NH3-32` both when blocked.

A row "Play on the app" with "Install" at the right, secondary unless this file says otherwise. The boards' second line, "Turn on notifications there too.", is replaced:

| | Second line |
|---|---|
| Android 13 and later | "Better notification controls" |
| The same, blocked | "Turn on notifications there instead." |
| Android 12 and earlier, version unknown, or a computer | none |

**Where**

- The Profile's Notifications section: under the Turn on row, or alone at the top once notifications are on. The lobby's notification row: under Turn on, and still there once they are on. Never instead of Turn on.
- Never inside the installed app, nor on an iPhone, whose steps are the installing.

**When, on Android Chrome** (told as in `notification-steps-to-skim`): always, from the first draw, until the app is installed. Chrome only offers installing (`beforeinstallprompt`) after a tap and
30 seconds on the site ([web.dev](https://web.dev/articles/install-criteria)), so a row that waited for the offer would usually arrive late and push down what the player is reading. Instead the button is always there:

- offer in hand: a tap opens Chrome's own install prompt;
- no offer yet, or it was dismissed: a tap opens the steps under the row, "In Chrome's menu:" then [dots] by the web address · [install] *Install and create shortcut* · *Install* (the owner's phone, 2026-12-26). A second tap closes them. If the offer arrives while they are open, they stay.

**When, anywhere else:** only while the browser offers it, since the menus differ. An offer that comes after the row's place has been drawn waits for the next draw: a return to the page, or the lobby row being opened. After a dismissal the row goes, at
the next draw, until the browser offers again. Firefox and Safari never offer.

**Blocked, in Chrome on Android 13 and later** (the browser, not the app):

| | The screen, top to bottom |
|---|---|
| Not installed | "Notifications are blocked." (warning) · the row, with Install as the **main** button · "Or allow them in this browser:" · the steps |
| Installed | "Notifications are blocked." (warning) · "Open the app and turn on notifications there." · "Or allow them in this browser:" · the steps |

Turning them on in the app clears this screen by itself, as the owner saw. Blocked anywhere else, Android 12 and earlier or an unknown version included: the steps with their own lead, no Install and no "Open the app".

**Is it installed?** Yes once `appinstalled` has fired on this page (it does for Chrome's menu too), or when `navigator.getInstalledRelatedApps()` names the app. The second is what a reload relies on, and it notices an uninstall. It needs the
manifest to list itself under `related_applications` as `webapp` ([web.dev](https://web.dev/learn/pwa/detection)). Read it, and the Android version, with the push state and draw nothing before all have answered. Where `getInstalledRelatedApps` is missing or fails, treat the app as not installed: the button still
works, by the menu. Once installed and not blocked, the row is gone.

**Which Android?** Chrome hands notifications to the installed app only from Android 13 (`onWebApkLaunch` in [Chromium](https://raw.githubusercontent.com/chromium/chromium/main/chrome/android/java/src/org/chromium/chrome/browser/browserservices/permissiondelegation/NotificationPermissionUpdater.java) returns early below it).
On 12 and earlier Chrome's block still holds inside the app, and the phone's settings can't lift it. The user agent always says "Android 10", so ask
`navigator.userAgentData.getHighEntropyValues(['platformVersion'])` ([Chromium](https://www.chromium.org/updates/ua-reduction/)). It asks the player nothing, but the browser may refuse or leave the value out. Missing, refused, empty or slow (the limit `readPushState` uses) is
"unknown", treated as 12: the steps work on every version. Not tried on a phone yet.

The app can still be installed from Chrome's menu on an old phone, so the installed Android app's blocked list has one line under it, unless the version is known to be 13 or later:
"Still blocked? Open this page in Chrome and allow them there."

**Building it**

- Listen from the root layout, since the event can fire before the Profile is drawn, in one small module both screens read. `preventDefault()` also holds back Chrome's own install banner, which the owner's phone showed over the Profile: that is wanted.
  Never call `prompt()` except from a tap, and use each event once.
- The manifest has no `id`, which decides what counts as the same app: say in the PR whether to add one now, before many people install.
- It waits for `notifications-off-line` because installing on Android ends the browser's subscription, which that item reports. It shares `NotificationsSection.svelte`, `LobbyView.svelte` and `lib/push.ts` with `notification-test`: one after the other.

**Done when** unit tests cover, on Android Chrome, offered, not offered, dismissed, installed by the event and by the read, a failed read, blocked both ways, and each of these on Android 12, 13 and an unknown version; and elsewhere, offered, a late offer, dismissed, never offered and blocked. A browser test with a
faked event and user agent shows the row in both places, that a late offer moves nothing on the screen, and the menu steps opening.
