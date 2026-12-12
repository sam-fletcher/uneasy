---
title: "Should \"Unread from here\" make an old, un-sent ping fire at once?"
checked: "DECISIONS: Chat and the action log > Pings (a ping reminds once; a later ping arms it again; a ping counts only while its target hasn't read past it), Notifications > The reminder design (a ping is held an hour) and Editing a chat message. They rule when a ping is armed, and say nothing of a player marking a message unread again, so none settles it."
---

A ping reminds once, an hour after it was written, if the message is still unread. If the target reads it
before that, it is never sent. "Unread from here" moves their read marker back, so a ping they had read
becomes unread again. Its clock is the time the ping was written, not the moment they un-read it, so if
it is already more than an hour old it is pushed on the very next tick (up to 30 minutes later, or in the
morning if that falls in their quiet hours), a buzz for something they chose to mark unread themselves. The
build leaves this as is.

Alternative: restart the ping's clock when the marker is rewound past it, so it fires an hour after the
rewind instead. Say which you want.
