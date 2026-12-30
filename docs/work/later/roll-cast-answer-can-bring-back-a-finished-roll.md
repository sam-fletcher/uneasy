---
title: "A finished roll can come back when a cast's answer arrives after its whole plan has ended"
order: 345
---

**Rare:** needs the socket to drop and the whole plan to end before the cast's answer arrives.

Found reviewing #505 (`castRollAnswer`, now in the table page's `ws/rollReads.ts`). The answer is dropped only if the socket
announced the roll (`state.announced`) and its fetch has landed. A roll that resolved and was cleared
while the socket was DOWN is never added to `announced` (a resync brings "no roll", it announces
nothing), so a cast's answer reaching the page after the plan ended and the socket dropped passes both
guards and puts the finished roll back on screen with `activeRollParticipants = []` and a fetch of its
own. The reviewer saw it in 26 of 20,000 random orders of the events and answers.

Checked against the code: the guards are `activeRoll?.id === roll.id` and `announced.has(roll.id) &&
!fetchOut`; neither knows a plan whose roll ended unseen. `castRoll.test.ts` still pins roll 9
replacing roll 10, which is the intended case for a roll the page has not seen, and must keep passing.

Likely fix: remember the plans whose `plan.resolved` or whose cleared roll the page has seen, or
compare the cast's answer with the plan's status the page holds, before installing it.
