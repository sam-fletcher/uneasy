---
title: "Should the app ask players to install it, beyond the iPhone's notification step?"
checked: "Read docs/decisions/notifications.md: it rules the reminder ladder, the app-icon badge and measuring revoked subscriptions, but says nothing on asking players to install. The private research report behind it recommends asking. Read LobbyView.svelte and pingMe.ts: today the only ask is on iPhone and iPad, where notifications need the installed app, and it appears when the player turns notifications on."
---

**Deferred by the owner (2026-12-14):** "It might be a good idea, it might not
be." Raise it again when notifications are next worked on, or once the
reminder measurements show how many subscriptions browsers revoke.

**As built:** the app asks only on iPhone and iPad, and only when the player
turns notifications on, because those devices send no notifications to a
website that isn't installed.

**For asking more widely:** on Android and desktop Chrome, an installed app
keeps its notification permission, while Chrome can silently take it back from
a website that a player rarely opens. That is the risk for a slow, turn-based
game. The badge with the count of tables where it's your move also appears
only on the installed app.

**Against:** an install prompt is one more ask of a new player, and most
players may never need it.

**If yes, settle:** where the ask appears (the lobby, the profile, after a
first reminder), how often it may repeat, and whether it waits for a sign
that the player is staying (say, a second game).
