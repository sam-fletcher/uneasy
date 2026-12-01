---
title: "Should the reminders line on someone else's retinue stay a warning?"
checked: "The marks ruling of 2026-11-30 (warnings only where the viewer can act; private decisions file, 'Screen anatomy' → 'Marks') and RetinueView's comment on why the reminder is suppressed on your own retinue (you know whether you are here, and 'reminders off' reads as a scold aimed at yourself). Neither settles how a line about someone else is drawn: the ruling's test is whether the viewer can act, and a chat nudge is an action, so it does not settle this. Open."
---

On someone else's retinue, a player who is waited on shows a reminder line about their device. If that
player has no device set up, the line is a warning in the danger-adjacent orange `Notice`, reading
"No device set up for reminders". The gate is in `RetinueView.svelte`: the reminder is derived only
when the game is waiting on that player and the viewer is not that player. So the line exists only
while someone else owes the table a move, and the viewer learns they won't be pinged and can nudge
them in chat.

The 2026-11-30 marks ruling says a warning appears only where the viewer can act on it. A chat nudge
is an action, so the line may stay. But nothing is at risk, and the line is information about another
player, not a warning about the viewer's own things. The options:

- **(a)** Keep it as built: a warning-toned notice on others' retinues while they are waited on.
- **(b)** Keep it, but draw it as plain secondary text, the same tone as the reminder line on your own
  retinue. It stays visible and it stops reading as a danger. **Recommended.** The viewer can act (a
  chat nudge), but nothing is at risk, so it is not a warning.
- **(c)** Remove it. The viewer can already see the waiting state on the table, and the nudge
  happens in chat without the line.

Owner's call: which of (a), (b) or (c). If (b) or (a) is chosen, the code change is small and sits in
`RetinueView.svelte` (the `reminder.unreachable` branch) and its render test.
