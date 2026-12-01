---
title: "Server: two step-5 calls at once can both write; poll in spread_rumors_open_blank"
order: 77
---

Left over from the prepare-plan and refresh-assets gate (hand-over note `gates-and-races-b21d3a`).

1. **Two concurrent step-5 calls from the holder** (prepare+prepare, or prepare+refresh) both pass
   `requireTurnEndOpen`, which reads `ComputeRowState` outside a transaction. Both then write, and
   only one's `MoveFocusPlayer` wins, so a turn can get two step-5 actions (two plans, or a plan and
   a refresh). Fix: take the conditional focus move first and write only if it won (or make the
   write and the move one transaction). Write a failing test first: two goroutines posting
   prepare-plan as the focus player from `post_scene_action`, asserting exactly one plan exists.
   `handler/gate_prepare_and_races_integration_test.go` has the harness shape.
2. **`frontend/tests/e2e/spread_rumors_open_blank.spec.ts`** reads `/plans` once right after the
   panel closes, a read-before-write race: the panel can close before the prepare POST lands. Poll
   with `expect.poll` instead. It flaked once in a full run on the gate branch and failed 6 of 12
   with `--repeat-each=12 --workers=6`; the server log showed every prepare answered 201, so the gate
   was not the cause. Not run on `main`, so whether it flakes there too is unverified.
3. **Stale comment in `handler/row_state.go`** on `broadcastRowState`: it says clients can retry a
   failed kickoff via `/resolve`, which they cannot. Fix it once
   `questions/resolve-retry-route.md` is answered.

**Model:** Haiku, high effort.
