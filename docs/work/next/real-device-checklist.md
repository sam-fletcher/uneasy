---
title: "For the owner: five checks only a real phone can do"
order: 95
---

The test browser can't reach these, and nothing in the repo records them as done. Run them on a phone
and delete this file (or edit what's left) in the coordinator's next setup PR.

- [ ] A real push notification is delivered, and tapping it opens the table.
- [ ] The lobby's notification row in its three states: on, blocked, and an iPhone's "Add to your Home Screen".
- [ ] Chat on iOS Safari: a long-press on a message opens the sheet with no text-selection
  handles, no magnifier and no system callout, and lifting the finger doesn't also show the
  message's time; a tap still shows it, and a scroll over the feed doesn't open the sheet.
- [ ] A redeploy mid-game with two clients open: both reconnect without a manual refresh.
- [ ] An iPhone's keyboard at the table, in Safari and from the Home Screen: in Chat during a
  festivity, the message box sits just above the keyboard with the history over it; closing the
  keyboard leaves the table filling the whole screen.
