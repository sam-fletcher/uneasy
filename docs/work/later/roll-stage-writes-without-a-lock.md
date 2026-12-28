---
title: "A delayed duplicate can move a roll's stage back"
order: 352
---

**Rare:** each needs the same player's request to arrive twice and overlap itself (a resent request, or
a second device); the page's busy flag stops a second tap. Found while locking the last difficulty
vote; read in the code, not run.

- **`CallVote` and `SkipVote`** ([rolls_leverage.go](../../../handler/rolls_leverage.go)) check the stage
  on an unlocked read, then write it unconditionally. A duplicate that passed the check and writes late
  can put a roll back to `voting` after the ballot closed, or back to `leverage` after it resolved.
  The fix is to check the stage on the locked row (`LockDiceRoll`), as `Vote` does.
