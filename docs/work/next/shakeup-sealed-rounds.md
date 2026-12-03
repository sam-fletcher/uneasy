---
title: "Shake-Up: reacting to a spend is sealed rounds (server)"
order: 154
---

The owner replaced the one-token-at-a-time reaction (design board r21, 2026-12-03; the rules
are in the private rulings file under "Shake-Up" and in ADR-008's 2026-12-03 amendment, which
the session should read first). Today every adjustment clears every pass, so each raise costs a
round trip and a defender can't commit early (lowering is refused at the cost floor). Now:

- **A round.** Every player other than the spender who holds tokens in the act picks once,
  unseen: raise by n, lower by n, counteract up to n, or let it stand. A pick can join a certain
  part and a conditional part: "lower 1 & counteract up to 1 raise", "raise 3 & counteract up to
  1 lower". When the last pick is in, all are revealed together and resolved.
- **Another round** opens only if tokens were spent on both sides in that round. It asks everyone
  again, from where the cost now stands. Otherwise the window closes, the cost is fixed, and the
  spender pays the extra or abandons, as today.
- **Counteracts only at the ends.** − below 0 extra turns the rest of the pick into a counteract
  (tokens held against raises). + past the **ceiling** (the spender's remaining pool + 1 extra,
  fixed for the spend) turns the rest into a reserve (held against lowers). An unneeded
  counteract or reserve costs nothing.
- **Charging.** Lowers are matched against raises first. When a side spends fewer tokens than it
  offered, they come from whoever has the most tokens, then whoever ranks highest in the act.
  Raises that together pass the ceiling go back, starting with the raisers charged last.

**Blocked on** [questions/shakeup-sealed-round-edges.md](../questions/shakeup-sealed-round-edges.md)
for two edge cases: lowers past the floor, and whether a reserve answers a counteract.

## Files

- `db/migrations/066_*`: a picks table, one row per (spend, round, player): certain amount and
  direction, conditional amount, created_at; UNIQUE (spend_id, round, player_id), cascading like
  045. A `round` column on `shake_up_spends`. Drop `shake_up_spend_passes` (a stand is a pick).
  Keep `shake_up_cost_adjustments` as the record of what each round actually burned, or replace it.
- `db/queries/shake_up.sql`, then `make sqlc`.
- `game/shake_up.go`: the round's resolution as one pure function, table-tested in
  `game/shake_up_test.go`. In: the extra at the round's start, the ceiling, each pick, each
  picker's pool and rank in the act. Out: each player's tokens spent and returned, the new extra,
  and whether another round opens.
- `handler/shake_up_pay_abandon.go`: `ShakeUpAdjust` and `ShakeUpPass` give way to one pick route
  (`POST /tables/{id}/shake-up/pick` in `cmd/server/main.go`). Keep the existing shape: one
  transaction under `LockShakeUpSpend` (`FOR NO KEY UPDATE`, never the games row), re-read the
  open state and pools inside it, announce through `deps.InTx`'s manager. The last pick resolves
  the round in the same transaction. `shakeUpGateClosed`, `ShakeUpCommit`'s waiting check and
  `computeShakeUpWaitees` (`handler/wait_state.go`) count picks for the current round.
- `handler/shake_up.go` `GetShakeUp`: another player's pick in the open round is only "has
  picked", never its contents (hidden-information rule: a choice that hasn't taken effect may stay
  sealed). Finished rounds are public in full.
- `handler/system_posts.go`: one log line per round, revealed with it, and "Round N:" only once a
  second round opens. A return is explained only when one happens. Drop the per-tap adjust and pass
  posts.
- WebSocket: a "picked" event with no contents while the round is open; a "round resolved" event
  carrying the revealed picks and charges.
- `frontend/src/lib/api/shakeup.ts`: the snapshot and the pick call (the screen is
  `shakeup-react-screen`).

## Deploy effect on a spend open mid-reaction

The migration leaves an open spend in round 1 with no picks. Adjustments already made stay burned
and stay in the cost; the passes are dropped, so everyone holding tokens is asked again from the
current cost. A tab open across the deploy calls the removed adjust and pass routes and gets a 404;
the usual stale-tab reload fixes it. Merge this together with `shakeup-react-screen` (one PR, or
the screen's PR based on this branch), since this removes the routes the current screen calls.

## Done when

- The resolution's table test covers: no conflict, closed at once; raise met by a counteract, so
  a second round opens; an unneeded counteract costs nothing; two sealed raises past the ceiling,
  one returned from the poorer raiser; several counteracting defenders, charged richest first and
  then by rank; a reserve answering a certain lower; and the blocked edge cases as ruled.
- Integration tests in `handler/shake_up_reaction_gate_integration_test.go` and the log tests
  drive a two-round spend end to end. Another player's open pick never reaches a non-picker in
  `GetShakeUp` or on the socket. Two picks racing for the last slot resolve the round once.
- `handler/shake_up_log_coverage_test.go` passes with the new posts.
- Model: Sonnet or above. The brief leaves the lock and transaction shape to the session.
