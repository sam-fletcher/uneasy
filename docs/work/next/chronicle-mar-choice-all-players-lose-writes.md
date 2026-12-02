---
title: "Chronicle Histories: on a mar every player's mar-choice can overwrite another's"
order: 71
---

Found by the plan-write-races session (`notes/plan-write-races-02cd68.md`), by reading; not reproduced.

On a mar, all players choose one option each through `mar-choice` (`chMarChoiceHandler`,
`handler/plan_chronicle_histories.go`). Each request reads `resolution_data`, applies the choice's effect
(a break, an invocation) and saves the whole blob, with no lock. Two players choosing at once both read the
same blob, so one's entry in `MakeMarChoices` and its step record are lost while its effect (a broken
artifact, say) stays applied. The "everyone has chosen" gate then keeps waiting on a player who did choose.

**The fix:** the shape used for `join-council` (this session): `LockPlanForUpdate` at the top of one
transaction through `deps.InTx`, the effect and the record under it, broadcasts after the commit.
`chApplyMarEffect` takes the queries it should write through, so it can run inside the transaction.

**Done when:** an integration test fires two players' `mar-choice` at once and both are recorded every
round; it fails on `main`.
