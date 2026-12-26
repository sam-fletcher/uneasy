---
title: "Notification steps made to skim, first in the Notifications section and the same in the lobby"
order: 41
---

Ruled 2026-12-26: [Notification help](../../decisions/notification-help.md). Canvas
https://claude.ai/artifact/5iMnobCaYoE1kADmCbdek5: `NH3-40` iPhone, `NH3-30` Android Chrome, `NH2-50` to
`NH2-58` the other cases, `NH2-12` the steps above Safari's sheet, `NH2-20` and `NH2-22` the section, `NH2-60`
the lobby on an iPhone. **Where a board and this file differ, this file wins:** the boards on `p2` predate the last wording.

**The list.** One tap a line: its number, a 24px icon column, then the words, with the names to look for in
deep gold (`--color-text-gold`; add the use to `docs/style/colour.md`'s table). A line with no icon keeps the column
empty. Icons are drawn in the house idiom (24×24, stroked) and are decoration for a screen reader, so a line that is only an
icon and a place needs the button's name in hidden words ("Page menu, in the address bar"). It is still a real `<ol>`.

**The cases.** `*gold*`; the icon in brackets. Pure functions in `lib/push.ts`, unit-tested by user agent.

*iPhone and iPad, not installed.* Lead: "Add to your Home Screen to get notifications:". Every list but
"other browsers" ends: "*Add*, at the top" · "Open it from there and log in".

| Case, told by | Lines before the ending | Source |
|---|---|---|
| iPhone Safari 26 and later (`Version/`; the iOS number in the user agent is frozen) | [menu] in the address bar · [share] *Share* · [chevron] *View More* · [plus] *Add to Home Screen* | iOS 27.2 simulator; [Apple](https://support.apple.com/en-us/guide/iphone/iphea86e5236/ios) |
| iPhone Safari before 26 | [share] *Share* · Scroll down · [plus] *Add to Home Screen* | [Apple, iOS 18](https://support.apple.com/en-us/guide/iphone/iph42ab2f3a7/18.0/ios/18.0) |
| iPhone Chrome (`CriOS`) | [share] *Share*, right of the web address · [plus] *Add to Home Screen* | [Google](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DiOS) |
| iPad Safari (reports as a Mac with touch) | [share] *Share* · [chevron] *View More* · [plus] *Add to Home Screen* | [Apple](https://support.apple.com/en-us/guide/ipad/ipad8f1f7a29/ipados) |
| Other browsers (`FxiOS`, `EdgiOS`, the rest) | "Open this page in *Safari*. No need to log in there." then the iPhone Safari 26 list and the ending; a secondary "Copy link" | as above |

Under every list but the last: "No “Add to Home Screen”? Open this page in the Safari app." It is for a page opened inside another app (a chat app's own browser), which can look like Safari to us;
"the Safari app", because that player may think they are in Safari (the session's wording; `NH3-40` says "in Safari"). The iPhone Safari 26 list must stay above
Safari's sheet at 375×812 when `/profile#notifications` is opened, so it goes straight under the heading.

*Blocked.* A warning notice: "Notifications are blocked. To allow them:". No list ends with a reload, though `NH3-30` and the `p2` boards do: once the player
allows them, the page swaps the steps for "Turn both on" by itself (`onPushPermissionChange`, and a re-read on return to the page; tried in Chromium, both allowing and clearing the block). `install-button` later puts Install above Android Chrome's steps, on Android 13 and later.

| Case, told by | Lines | Source |
|---|---|---|
| Android Chrome (`Android`, `Chrome/`, no `EdgA`, `SamsungBrowser`, `OPR`, nor `navigator.brave`) | [sliders] left of the web address · [three sliders] *Permissions* · [bell] *Notifications* on | the owner's phone, 2026-12-26; [Google](https://support.google.com/chrome/answer/3220216?co=GENIE.Platform%3DAndroid) gives the longer way, ⋮ then Site controls |
| Other Android browsers | Your browser's menu or settings · *Permissions* or *Site settings* · [bell] *Notifications*: *Allow*; under it "Can't find it? Open this page in Chrome." | general, unconfirmed by design |
| Android, installed app | [gear] Your phone's *Settings* · [bell] *Notifications* · *App notifications* · [toggle] *Uneasy* on | the owner's phone lists it there; [Google](https://support.google.com/android/answer/9079661) |
| iPhone, installed app | [gear] The *Settings* app · [bell] *Notifications* · *Uneasy* · [toggle] *Allow Notifications* on | [Apple](https://support.apple.com/en-us/guide/iphone/iph7c3d96bab/ios) |
| Computer, Chrome and anything unknown built on it | [sliders] left of the web address · [toggle] *Notifications* on | [Google](https://support.google.com/chrome/answer/3220216?co=GENIE.Platform%3DDesktop) |
| Computer, Edge (`Edg/`) and Brave (`navigator.brave`) | [lock] left of the web address ([sliders] for Brave) · [gear] *Site settings* · [bell] *Notifications*: *Allow* | [Microsoft](https://support.microsoft.com/en-us/edge/manage-website-notifications-in-microsoft-edge); Brave from its help page, second hand |
| Computer, Firefox | [sliders] left of the web address · [cross] beside *Send notifications* | [Mozilla](https://support.mozilla.org/en-US/kb/site-permissions-panel), second hand |
| Computer, the installed app, Chrome | [dots] at the top right of the window · *App info* · *Settings* · [bell] *Notifications*: *Allow* | [Google](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DDesktop) as far as Settings; the last line **not checked** |
| Computer, the installed app, Edge and any other | The app's own menu, at the top of the window · Its settings · [bell] *Notifications*: *Allow* | general, unconfirmed by design |
| Mac, the app added from Safari | *System Settings* · [bell] *Notifications* · *Uneasy* · Allowed | [Apple](https://support.apple.com/en-us/104996) |
| Mac Safari | *Safari › Settings*, in the menu bar · *Websites › Notifications* · This site: *Allow* | [Apple](https://support.apple.com/guide/safari/customize-website-notifications-sfri40734/mac); **not checked on a Mac**, see `notification-help-on-real-devices` |

An installed app is told by `isStandalonePWA()`, before the browser: it has no address bar.

*A browser that can't.* Warning: "This browser can't show notifications." Then "Open this page in Chrome, Edge, Firefox or
Safari", with a secondary "Copy link" at the right.

**The Profile's section** (`NotificationsSection.svelte`):

- What to do next goes above Reminders: the steps, or, when off, "Off on this device" with the main button "Turn both on" (today "Turn both on for this device") at the
  right. When on, nothing there until `install-button`. `docs/style/components/pages-outside-a-game.md` names the old button.
- "Turn off both on this device" stays last, now at the right. Pings gains `AtGlyph` at 16px, like the bell above it.
- After a browser prompt closed without an answer the Profile says nothing today. Both places now say
  "Nothing changed. You can try again.", shorter than the lobby's line today (the session's words).
- `enablePush`'s own errors reach the player raw (an `AbortError` in Brave with its Google push setting off). Say
  "Couldn't turn notifications on. Try again, or use another browser." (the session's words; [Errors](../../style/errors.md)).
- The two notes about a muted computer ("If Windows itself…") leave the blocked steps; `notification-test` gives them a home.

**The lobby's row** (`LobbyView.svelte`) uses the same component and words, and shows in every browser.

- Until the browser has been read: the row with its title and subtitle and no state word, and nothing inside. What can be told at once (an iPhone that isn't installed, a browser with no
  push at all) is drawn at once. Today the state starts as `unsupported`, which would flash the "can't" notice.
- iPhone, not installed: title "Add to your Home Screen", subtitle "To hear when it's your move.", no state word; the steps without their lead.
- In every other state the title and subtitle stay as they are: "Turn on notifications", "Moves might be days apart." Only the state word and what is inside the opened row change (`NH3-10`, `NH3-11`):
  - **Off,** "off": one line, "Notifications" over "We'll tell you when it's your move.", with the main button "Turn on" at the right.
  - **On,** "on": "We'll tell you when it's your move."
  - **Blocked,** "blocked": the warning and its steps.
  - **Can't,** no state word: the "can't" notice.
- On a server without push keys the row is as for Off, and a tap says "Push isn't configured on this server yet."

**The table's "Ping me" row** (`lib/pingMe.ts`, `pingRowVisible`) shows for `unsupported` too. Update its comment and the
2026-12-08 bullet in `docs/style/colour.md`.

**Done when** each case renders from a faked user agent at 375px, `profile_push_state.spec.ts` and the lobby's specs
cover off, blocked, iPhone and can't, a test fails on "Uneasy" in a step that isn't a quoted label, and the style docs say what the code does.

**One loose end,** in a commit of its own: `lib/passkey.ts` names the game in a sentence. "This device already has a passkey. Log in with it instead."
