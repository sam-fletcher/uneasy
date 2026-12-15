---
title: "A server stopped between the steps of a move still strands a duel's last bout and the plans that close themselves"
order: 342
---

`MovesOutliveTheConnection` ([middleware/moves.go](../../../middleware/moves.go)) lets every writing request run to
its end when the player's connection drops, so a move no longer stops half done because a phone went. It cannot
carry a move past the server stopping (a deploy, a crash) or past the request timeout (30 s). Where a move is not
one transaction, a stop between its steps strands the same way a dropped phone used to. Found reviewing #507. All
of it is on `main` too.

- **The last bout** ([handler/plan_propose_duel_bouts.go](../../../handler/plan_propose_duel_bouts.go)) commits the
  bout and creates the final roll in one transaction, then resolves the roll (`pduelResolveFinalRoll` →
  `finalizeRoll`) outside it. Stopped between the two, the roll is left open with nobody named to act: a retry,
  `make-choice` and `/complete` all answer 409. The roll's resolution wants to be in the bout's transaction, or the
  roll resolved by whatever next reads a roll that has all its dice and no leverage window.
- **A plan that closes itself after its choice.** `MakeChoice` and the other callers of `maybeAutoComplete`
  ([handler/plan_resolution.go](../../../handler/plan_resolution.go): the make/mar choice, Exchange Courtiers'
  two call sites, Propose Decree's enact-law step, the roll's own auto-apply) save the choice, then close the
  plan. Stopped between the two, the duel is left `done` but resolving: a Propose Duel has no Complete button
  (nor, from reading, have Exchange Courtiers, Propose Decree or Make Introductions), so nobody can finish it,
  and a festivity around it stays paused. (The festivity's panel ignores a duel that has resolved, so a stopped
  server between a duel's store and its hand-off does not trap the host; this one is before the store.) The
  choice and the close want to be one transaction, or the close to be repeatable from the row state: a plan
  whose choice is committed and whose `CanComplete` passes closes itself at the next request that touches it.

- **A cast saves "cast" before it creates the roll.** Chronicle Histories' `cast-roll`
  ([handler/plan_chronicle_histories.go](../../../handler/plan_chronicle_histories.go)) saves the closed invoke phase
  ("the dice have been cast"), then validates and creates the roll. Stopped between the two, the plan says the dice are
  cast and has no roll, and the retry gets 409 "the dice have already been cast". #511 (`castPlanRoll`) makes each of
  the six casts one transaction (Chronicle, Spread Propaganda, Spread Rumors, Make Introductions' `finalize-peers`,
  Propose Decree's `call-roll`, Exchange Courtiers' decline of a fair trade), so once it merges this case is closed
  for them. Until then it is open.

Test it by cancelling the context between the two steps (a `queryHook` that cancels after the named query, as in
`close_survives_dropped_request_integration_test.go`): a dropped connection no longer does, but a stopped server
does exactly this.
