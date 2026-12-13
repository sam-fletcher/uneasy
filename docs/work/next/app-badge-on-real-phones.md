---
title: "For the owner: the app-icon badge on a real phone"
order: 98
---

The badge is drawn by the phone, so no test can see it: browser tests only saw the calls that set it. Once it has
deployed, check on the installed app (Home Screen on iPhone, installed on Android) with notifications on, and
delete this file (or edit what's left) in the coordinator's next setup PR.

- [ ] With the app closed and two tables waiting on you, a turn reminder arrives and the icon shows 2.
- [ ] Opening the app from its icon, after moving at one of them, leaves the icon showing 1.
- [ ] With nothing waiting on you, opening the app clears the number.
