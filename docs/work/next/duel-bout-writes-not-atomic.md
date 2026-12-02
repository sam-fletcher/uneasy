---
title: "Later: Propose Duel's bout-declare and bout-respond can overwrite each other's writes"
order: 150
---

Found by the e2e-seed-flake session (`notes/e2e-seed-flake-725cc7.md`, "Noticed, not fixed").

In `handler/plan_propose_duel_bouts.go`, `bout-declare` creates the bout row and *then*, in a second
write, saves the duel's bout counter into the plan's `resolution_data`. `bout-respond` reads the whole
`resolution_data` at its start and writes all of it back. A respond that reads between declare's two
writes puts the old counter back, and the next declare computes a bout number that already exists and
fails on `duel_bouts_plan_id_bout_number_key` (a 500).

Players can't hit it: the responder only learns of the bout from the broadcast sent after the save. An
API call fired early can, and the `propose_duel` "a new bout starts from Higher" spec did (it now waits
for the declare response).

**The fix:** declare's two writes in one transaction, and respond either in the same kind of transaction
holding the plan row (`SELECT … FOR NO KEY UPDATE` on `plans`, never on `games`: a lock on the game row
blocks every post and secret insert for that game) or writing only the keys it changes. Check the other
`resolution_data` read-modify-write handlers in the duel for the same shape while there.

**Done when:** an integration test that fires a respond between declare's writes fails on `main` and
passes, and two declares at once give one bout and one refusal, not a 500.

**Model:** Sonnet, high (a transaction shape to choose).
