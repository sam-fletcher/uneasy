---
title: "Should a ping that is days old still be pushed when someone turns reminders back on?"
checked: "DECISIONS: Chat and the action log > Pings (a ping reminds once; a later ping arms it again) and Notifications > The reminder design (a ping is held an hour; a wait's reminders end at day 7). The day-7 end is stated for waits; the ping rulings say 'once or never' and name no age limit, so none settles it."
---

A ping waits an hour and is then pushed once if still unread. If the target has notifications
off the ping just waits; when they turn them on it is sent, however old. A ping is never resent,
but a three-month-old unread one could arrive out of the blue.
The build follows the ruling literally (no age limit). Say if you want one (7 days, say).
Archiving narrows this: once `next/notifications-skip-archived.md` lands, a ping on a table gone quiet for 30 days
is never sent, so only a table still being played can push a ping older than that.
