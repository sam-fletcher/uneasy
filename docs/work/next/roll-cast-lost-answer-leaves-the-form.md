---
title: "A cast whose answer is lost leaves its form up, and the retry is refused"
order: 343
---

A second tap doesn't cast a roll twice, but the player can be left in front of the cast form. When the request
reaches the server and its answer is lost while the socket is silent, the page has heard of no roll: the form
stays, and tapping again is refused as already cast until the page reconnects or reloads ("the dice have already
been cast"; Make Introductions' `finalize-peers` says "plan roll already exists"). One phone dropping is enough.
Every plan that casts has it.

Found reviewing #516, and read from the code, not reproduced in a browser. An `Idempotency-Key` is not needed,
since nothing lands twice. What is missing is a reread: on a failed cast the page could ask for the plan's roll
(`castRollAnswer` in `ws-handlers.ts` installs one it is handed) so that the form gives way. See the recurring bug
shape "A refused move, or a reread after it" before changing what the form keeps, and pin it in a browser with a
lost answer (`frontend/tests/e2e/helpers/lost_answer.ts`).
