---
title: "Propose Duel: both duellists committing at once can lose a write, or leave the duel stuck in setup"
order: 69
---

Found by the plan-write-races session (`notes/plan-write-races-02cd68.md`), by reading; not reproduced.

`elect-champion` and `select-stakes` (`handler/plan_propose_duel_setup.go`) are the two simultaneous
steps of the duel's setup: both duellists act in the same minutes, so two requests can be in flight.
Each reads `resolution_data`, changes its own part and saves the whole blob back, with no lock.

- `elect-champion`: the second save can erase the first duellist's champion election.
- `select-stakes`: "both have committed" is decided by counting stake rows after the caller's own insert.
  Two commits at once can each count before the other's rows are visible, so neither advances the duel
  to its bouts and it sits in setup with both sides committed. The phase write itself is a lost-update
  risk too.

**The fix:** the shape used for `join-council` and the bout routes (this session): `LockPlanForUpdate`
(`SELECT … FOR NO KEY UPDATE` on `plans`, never `games`) at the top of one transaction through `deps.InTx`,
decide from the locked row, broadcast after the commit. For `select-stakes` the count of committed sides
is then taken under the lock, so the second commit always sees the first.

**Done when:** an integration test fires both `select-stakes` at once (fresh game per round) and the duel
reaches `bouts` every round; it fails on `main`.
