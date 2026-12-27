---
title: "For the owner: notification help on real devices"
order: 99
blocked: next/notification-test.md
---

The words come from the browser makers' pages, the iOS simulator and the owner's Android phone. These could not be tried. Once the notification
help has all deployed (the Profile's "Not getting them?" row is the last build), check them, and delete this file (or edit what's left) in the coordinator's next setup PR.

- [ ] **A Mac's Safari:** block the site's notifications, then follow the steps the Profile shows. Do they end with it allowed, and does the page then offer "Turn both on" without a reload? The same in Firefox on any computer.
- [ ] **Someone's iPhone:** follow the steps from Safari, open the app, log in, turn notifications on. Does "Notifications are on" appear, and does "Send a test"?
- [ ] The same iPhone, in Chrome: is Share right of the web address, with "Add to Home Screen" in it?
- [ ] **Android:** turn on in Chrome, tap Install, open the app. The Profile should say "Notifications are off" with no reload, and a turn on there should put both right.
- [ ] Android: after "Turn both on", does "Notifications are on" arrive, in Chrome and in the installed app?
- [ ] **A computer, in the installed app:** block notifications, then follow the steps. Chrome's page names the menu as far as Settings, not the switch in it; Edge's doesn't say.
- [ ] Android, notifications blocked for the installed app: do the steps match the phone's Settings? After allowing them there, does the app notice on return, or only once it is closed and opened again? Chrome copies the setting when the app starts.
- [ ] Android, blocked in Chrome with the app installed: after a reload, does the page say "Once it's installed, open the app…" rather than offer Install? And after an uninstall, does Install come back?
- [ ] The owner's Android, blocked in Chrome: does Install come first? If only the steps show, Chrome isn't giving the page the phone's version.
- [ ] Android: open Chrome's own ⋮ menu and compare its words with the steps under Install ("Install and create shortcut", then "Install"). The steps show only while Chrome isn't offering, which a phone that has been on the site before may never see. Does Chrome's own prompt come within 30 seconds of a first visit?
- [ ] Android and a computer's Chrome: Chrome's own install banner no longer appears on the site.
- [ ] Android: cancel Chrome's prompt, then tap Install again straight away. Does the prompt come back?
- [ ] Android with the app already on the phone: open the page in Chrome. There should be no Install. Uninstall it: Install should be back by the second time you come back to the page.
- [ ] Android: install from the row, and watch Chrome's tab. Does the row go at once, both by the prompt and by Chrome's own menu?
- [ ] Someone's Android 12 or earlier, if there is one: blocked in Chrome, does the page show only the steps, with no Install, and do they end with notifications on?
- [ ] **A phone, "Not getting them?":** tap "Send a test", go straight to the home screen, wait for the banner, then come back to the page half a minute later. Does the row say "It got here", or "It hasn't got here"? The page was suspended meanwhile: does an iPhone still hand it the worker's message? Same on Android.
- [ ] A phone, answer "No": are the settings named there, with those words, on the owner's Android and on someone's iPhone?
- [ ] A Mac, and a Windows computer, with the app installed from Chrome or Edge: in the system's notification settings, is it listed as the browser or by the app's name? The row says "Your browser is allowed" on a Mac and "Your browser is on" on Windows.
- [ ] Android, the installed app: "Send a test", then "No". Is the app listed under App notifications by its own name, as "Uneasy is on" says?
- [ ] A phone, "Try again": if a test ever reads "It hasn't got here", tap it. Does a new test arrive, and does the section go on saying "On" meanwhile?
- [ ] A computer: does the test's banner appear on screen? It was seen to reach desktop Chrome's list of notifications, not seen on a screen.
- [ ] **Android, idle:** a reminder reaches an Android phone that has lain idle and unplugged for an hour or more. (Pushes now go with high urgency, 2026-12-27; check the next idle phone, and whether its "push notify: accepted" line is in the logs.)
