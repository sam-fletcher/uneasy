---
title: "For the owner: notification help on real devices"
order: 99
blocked: next/notification-test.md
---

The words come from the browser makers' pages, the iOS simulator and the owner's Android phone. These could not be tried. Once the notification
help has all deployed (`notification-test` is the last build), check them, and delete this file (or edit what's left) in the coordinator's next setup PR.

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
