---
title: "A delayed duplicate can move a roll's stage back, or settle a plan-less roll twice"
order: 352
---

**Rare:** each needs the same player's request to arrive twice and overlap itself (a resent request, or
a second device); the page's busy flag stops a second tap. Found while locking the last difficulty
vote; read in the code, not run.

- **`CallVote` and `SkipVote`** ([rolls_leverage.go](../../../handler/rolls_leverage.go)) check the stage
  on an unlocked read, then write it unconditionally. A duplicate that passed the check and writes late
  can put a roll back to `voting` after the ballot closed, or back to `leverage` after it resolved.
  The fix is to check the stage on the locked row (`LockDiceRoll`), as `Vote` does.
- **Two last Readys on a roll with no plan.** `finalizeRoll` ([rolls_dice.go](../../../handler/rolls_dice.go))
  locks the plan and re-reads the roll only when there is a plan, so two `maybeAutoResolve`s at once both
  settle a plan-less one. Players reach such a roll in one way: the Shake-Up's, where the roller is the
  only participant. There a second settle rolls the dice again and adds its tokens too. It can't open the
  next roller's roll twice (`uq_one_shake_up_roll_per_category`, migration 044), but each settle asks who
  rolls next on its own: if the first has already opened that roll, the second opens the following
  player's beside it, or starts the spending step while a roll is still open; if neither has opened it
  yet, one of the two inserts fails on that index.
  The other way in, `POST /api/tables/{id}/rolls`, is mounted but no page calls it. The fix is to lock
  the roll row and check `resolved_at` in `settleRoll`'s transaction for these too.
