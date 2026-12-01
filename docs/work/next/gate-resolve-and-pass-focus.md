---
title: "Server: gate the plan-resolve and pass-focus routes on row state, as an allowlist"
order: 65
---

Found while reviewing #179 (duel clean-up deletion). The UI gates every route that destroys an
asset, but two direct-API routes predate any row-state gate, so a raw call can reach a break while
a duel's take waits, or a battle cost falls due out of turn.

- **`POST /plans/{id}/resolve`** (`ResolvePlan`, `handler/plan_resolution.go`) checks only that the
  plan is `pending` and on the current row. It never consults `ComputeRowState` and never looks for
  another plan already resolving on the row. So a second plan can start while a duel's take waits.
  The duel's roll is already `resolved`, so the one-open-roll guard does not stop it, and that
  plan's break route can then destroy a staked asset.
- **`POST /tables/{id}/pass-focus`** (`PassFocus`, `handler/turn.go`) checks only that the caller
  holds focus. `rowAdvanceBlockReason` (`handler/turn.go`) does not look for resolving plans, so with
  no pending plans left the row can advance while a duel is still `resolving`. Battle costs then fall
  due, `warConflictGate` sits above `planResolvingGate` in `game/row_state.go`, and
  `/pay-battle-cost` with `break_asset` can destroy a stake. The UI never calls pass-focus.

**Build:**

- Gate `/resolve` so the plan is the row's next pending plan, per `ComputeRowState` (the same
  ordering the UI follows), and refuse anything else with 409.
- Gate `/pass-focus` on an allowlist of row states: advance only from the states the row is
  meant to advance from. This is the pattern #177 used for the main-character swap
  (`mainCharacterSwapOpenStates`). A state added later starts shut.
- Each gate gets an integration test that calls the raw route in a refused state and asserts 409.
  A test that only checks the UI does not count.

**Lesson for the hand-over:** build gates as an allowlist of row states, never a blocklist. A
blocklist lets a state added later through silently; an allowlist starts it shut.

**Model:** Sonnet. Open work across two routes and their tests.
