---
title: "A dropped request strands a duel (and a plan with no Complete button) between its save and its close"
order: 342
---

Found reviewing #507, which made the close itself survive a dropped connection: `autoCompleteIfDone`,
`announceStoredResolution` and `announcePlanResolved` (every close: the shared completion path, `resolvePlan`, and
the plans that store their own result) run on `context.WithoutCancel`. A phone that drops just after a step commits
cancels the request's context. What is left is the callers of `maybeAutoComplete` that don't go through
`autoCompleteIfDone`, and the other steps of a move that run after its first commit. Both are on `main` too.

**A plan is stranded, not only stalled.** The reviewer dropped the request after each query through the real routes:

- `make-choice` ([handler/plan_resolution.go](../../../handler/plan_resolution.go), `MakeChoice` → `maybeAutoComplete`)
  and the last `bout-respond` (through `applyForcedChoice`, near the end of the same file), dropped just after the
  state is saved, leave the duel `done` but still resolving. A festivity around it stays paused on it. The host sees
  "Your move" and "Duel complete" with nothing to press: a Propose Duel has no Complete button, and from reading,
  neither have Exchange Courtiers, Propose Decree or Make Introductions. So the plan cannot be finished by anyone,
  and the retry is refused (the choice is made).
- **The last bout has a wider gap** ([handler/plan_propose_duel_bouts.go](../../../handler/plan_propose_duel_bouts.go),
  the end of the bout's resolution, near its `finalizeRoll`). Dropped after the bout's commit but before the roll is
  saved, it leaves the roll open with nobody named to act. A retry, `make-choice` and `/complete` all answer 409.

The other `maybeAutoComplete` callers read the plan's outcome and `CanComplete` with the request's context before
they reach the close, so each has the same hole: Exchange Courtiers' two call sites, Propose Decree's enact-law
step and the roll's own auto-apply.

A fix that patches each caller leaves the next one (see the in-progress `claude/moves-outlive-the-connection`: one
middleware that detaches every writing request from the client's connection). Whatever it leaves, a server stopped
between the two steps of a move still strands the same way; the last bout's two-step save is the case to make one
transaction.

Test it by dropping the connection for real (a client that closes the socket) on `make-choice` ending a nested
duel and on the last bout.
