---
title: "What should the table see for a muted player whose line still says \"Reminder due …\"?"
checked: "Read docs/decisions/notifications.md ('The bell mutes only the current wait', 'What the table sees') and docs/decisions/chat-and-the-action-log.md ('A ping gets through a muted wait'). docs/rulings has nothing on muting, so no ruling says what a tablemate sees for a muted wait with a reminder queued. The 2026-12-20 ruling covers the reminded line only. The mute stops reminders but the table still waits (handler/push_notifications.go, 'A muted wait is only counted'), so the scheduled line reads 'Reminder due …' for a wait that will not be reminded."
---

**What is built now.** A muted wait in the `scheduled` state (no push yet for
the wait) still reads *Reminder due in ~40m* on the retinue, because the
server's verdict ignores the mute. Nothing is sent when that time comes, so the
line is false for that wait.

**What this PR does.** It leaves that line alone. The `reminded` line drops
the next-reminder clause for a muted wait, so it promises nothing there.

**The question.** For a player who has muted the wait, what should a tablemate
see: nothing about reminders at all, *Reminders muted* (plain), or the
last-notified line without a next time? A bell-muted player is choosing not to
be nudged, which is not the same as the reminders being off.
