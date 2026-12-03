---
title: "Later: two racing final ending votes can post endgame.mode_set twice"
order: 152
---

Found by the stale-row-advance session (`notes/stale-row-advance-a679d2.md`).

`CastEndingVote` reads the game before its upsert, so when the last two votes land together each can
see a complete ballot and both run `resolveEndingVoteIfComplete`. Since #268 the deferred row advance
happens once (`TestEndingVote_TwoFinalVotesAtOnceAdvanceTheRowOnce`), but each resolution still sets
the mode, closes the vote and posts `endgame.mode_set`, so that boundary line can appear twice, with
a second `endgame.mode_set` event.

**Fix to consider:** make the resolution itself conditional, e.g. closing the vote with
`UPDATE games SET ending_vote_open = false … WHERE id = $1 AND ending_vote_open` and posting, setting
the mode and advancing only for the call that closed it. No lock on `games`.

**Done when:** the same concurrent-votes test also asserts one `endgame.mode_set` post, and fails on
`main`.

**Model:** Sonnet, high (a concurrency change to a player-reachable route).
