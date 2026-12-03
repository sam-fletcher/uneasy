# eloquent-sanderson-8cacd9 — hand-over note

Branch `claude/eloquent-sanderson-8cacd9`. Built from
`docs/work/next/ending-vote-mode-set-posted-twice.md` (deleted).

## What changed and why

`CastEndingVote` reads the game before its upsert, so when the last two votes land together each can
see a complete ballot and both ran `resolveEndingVoteIfComplete`. #268 made the deferred row advance
conditional, but each resolution still set the mode, closed the vote, posted `endgame.mode_set` and
sent the `endgame.mode_set` event, so the boundary line could appear twice.

- New query `SettleEndingVote` (`UPDATE games SET ending_mode = $2, ending_vote_open = false WHERE id =
  $1 AND ending_vote_open RETURNING id`). It replaces the two separate writes (`SetEndingMode`, then
  `SetEndingVoteOpen`) in the resolution. One statement, so a failure cannot leave a closed vote with no
  mode. No lock on `games`; the conditional UPDATE is the same shape as `AdvanceRowFrom`.
- No row returned (`pgx.ErrNoRows`) means another call closed the vote first: the resolution returns nil
  and does nothing further. Only the call that closed it sets the mode, broadcasts, posts the line and
  makes the deferred advance. Its caller still sends `broadcastRowState`, which changes no state (as #268
  does on a lost advance).
- `SetEndingMode` and `SetEndingVoteOpen` stay: the dev `endgame` route and the vote's opening still use
  them.

Callers of `resolveEndingVoteIfComplete` (`git grep -n resolveEndingVoteIfComplete`): exactly one,
`CastEndingVote` (`handler/ending_vote.go`). On a lost close it logs nothing, skips the post, event and
advance, then runs its normal `broadcastRowState` and returns the reloaded vote state with 200. It is
not inside `deps.InTx`, so the held-manager rule from #259 is not in play.

## How it was verified

- `TestEndingVote_TwoFinalVotesAtOnceAdvanceTheRowOnce` now also asserts one `endgame.mode_set` post and
  one `endgame.mode_set` frame on a captured client, 25 fresh games. With the handler change put back
  to the two unconditional writes it fails in round 1 (two posts); with it, 25/25 rounds pass.
- `make check-fast`: passes. `make test-integration` on a private database: see the PR.
- Not run: e2e and the browser. No client code, payload or migration changed.

## Behaviour changes to look at before merging

Two final votes cast together now produce one "The table settles on …" line and one event, not two.
Nothing else changes: no migration, no payload change, so a parked game and an open tab see nothing new.

## Open questions for the owner

None.

## Noticed, not fixed

- The winner tallies the votes it read; a player who changes their vote in the same few milliseconds
  could land after that read and not be counted. The window closes the vote the same instant, so the
  vote that won stands. Not player-visible in practice, and fixing it would need the tally inside the
  close.
