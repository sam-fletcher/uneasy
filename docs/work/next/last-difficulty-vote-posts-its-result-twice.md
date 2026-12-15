---
title: "Two last difficulty votes at the same moment post the result line twice"
order: 335
---

Found reviewing the casts of #511. When the last two players vote together, both requests see the ballot
complete, and both set the adjusted difficulty, broadcast it and post "the vote resolved" line
(`EmitDifficultyVoteResolved`, [handler/rolls_leverage.go](../../../handler/rolls_leverage.go)). It happened in 24 of
25 races, on `main` as well. The roll ends at leverage once, so play goes on, but the table reads the result twice.

`Vote` is not under any lock: it saves the vote, reads the tally, and the one that sees the ballot full
announces. Two requests can both see it full. A fix to look at: lock the roll row (`SELECT … FOR UPDATE`) around
"save my vote, read the tally, and if full set the adjusted difficulty", and let only the request that moves the
roll from `voting` to leverage post; or make the adjusted-difficulty write conditional on the stage still being
`voting` (as `SetPlanResultIfResolving` does for a plan) and announce only when a row changed.

Test it with `raceHeld`-style parking (see `cast_lock_recheck_integration_test.go`), two last voters, and count the
result lines.
