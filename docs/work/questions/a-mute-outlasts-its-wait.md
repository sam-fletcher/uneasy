---
title: "Should a table's mute outlast a wait that someone else ends?"
checked: "Notifications, Quieter reminders and the pings ruling in Chat and the action log read. The older ruling says the bell mutes only the current wait, narrowed so a mute also ends after a set time; Quieter reminders says a move ends a mute but not what someone else's action does to a table's own mute, so it is open"
---

As built (`handler/mute.go`): the mute is on your seat at the table and ends when its time runs out, when you make a move
there, or when you tap Unmute. If someone else's action means the table stops waiting on you, the mute stays: a turn
that comes back before the date finds you still muted, and the bell (shown only while it is your move) reads "Muted".

A page already open shows the clock, not the struck bell, when such a wait comes back, until its next full load.

The older ruling, in Notifications, is that the bell mutes only the current wait, because a lasting mute would leave a
revived table silent. A mute that always ends after at most three weeks answers that fear. `chat-and-the-action-log.md`
("A ping gets through a muted wait") words it the same old way, so both change with the answer.

- **Keep it** (the session's recommendation): the sheet promises a length of time and says a move ends it early, and both
  stay true. Someone who muted for a week is not reminded again because two other players took quick turns.
- **End it with the wait:** the older ruling as written. The check would also clear the seat's mute when it drops a wait
  that has gone (`DeleteDepartedPendingNotifications`), so a turn that leaves and returns between two checks would still
  keep it.
