---
title: "Should \"Unread from here\" make an old, un-sent ping fire at once?"
checked: "DECISIONS: Chat and the action log > Pings (a ping reminds once, at the target's own cadence; a later ping arms it again; a ping counts only while its target hasn't read past it) and Editing a chat message. They rule when a ping is armed, and say nothing of a player marking a message unread again, so none settles it."
---

A ping reminds once, after the target's cadence, if the message is still unread. If the target reads it
before that, it is never sent. "Unread from here" moves their read marker back, so a ping they had read
becomes unread again. Its clock is the time the ping was written, not the moment they un-read it, so if
it is already older than their cadence it is pushed on the very next tick (up to 30 minutes later), a
buzz for something they chose to mark unread themselves. The build leaves this as is.

Alternative: restart the ping's clock when the marker is rewound past it, so it fires one cadence after
the rewind instead. Say which you want.
