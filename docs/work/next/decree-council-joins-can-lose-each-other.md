---
title: "Propose Decree: two players joining the council at once lose one of the seats"
order: 68
---

Found by the council-line-names-the-asset session (`notes/decree-council-asset-08b7f4.md`), pre-existing.

`pdJoinCouncilHandler` (`handler/plan_propose_decree_routes.go`) reads the plan's `resolution_data`,
appends the joiner to `SignatoryPlayerIDs` (and, since that session, to `CouncilLeverage`), and saves the
whole blob back: no transaction, no lock on the plan row. Two joins in flight read the same blob and the
second save overwrites the first.

Reproduced with a throwaway integration test (two joiners, `go`-routined posts, a fresh game each round):
**the lost-write happened in 12 of 12 rounds.** What is lost is the whole seat, not only the new asset
line: the loser is not in `SignatoryPlayerIDs`, so they are not on the council and the "who still owes a
decision" set keeps counting them. Their asset was already marked leveraged and their `decree` die already
minted, so they paid for a seat they do not hold.

Players rarely hit it (two people have to tap Join within one request's duration), but a table of 4–5 that
all join the moment the debate opens can. `decline-council` has the same read-modify-write shape against
`DeclinedPlayerIDs`.

**The fix:** the join's writes (leverage the asset, mint the die, add the member) in one transaction holding
the plan row (`SELECT … FOR NO KEY UPDATE` on `plans`, never on `games`: a lock on the game row blocks every
post and secret insert for that game, see `LockGameForTurnEnd`). Same for decline. It is the same shape as
`duel-bout-writes-not-atomic.md`; do them together, and check the other plan routes that read and re-save
`resolution_data` for it.
