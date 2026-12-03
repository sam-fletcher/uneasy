# Shake-Up reactions are sealed rounds (server)

Branch `claude/sealed-rounds-server-a8adf5`. Item: `next/shakeup-sealed-rounds.md` (deleted).

**Do not merge this PR alone.** It removes `POST /shake-up/adjust` and `/shake-up/pass`, which today's
screen calls, and `main` auto-deploys. Only the screen session's PR (`shakeup-react-screen`), which carries
these commits, merges.

## What changed and why

The one-token-at-a-time reaction (every adjustment cleared every pass) became sealed rounds: each
token-holder other than the spender picks once, unseen; the picks are revealed together; only the tokens that
took effect are spent; another round opens only if both sides spent and tokens remain. The rules are in the
private rulings ("Shake-Up") and ADR-008's 2026-12-03 amendment.

- **Resolution is a pure function**, `ResolveShakeUpRound` in `game/shake_up.go`, table-tested before any
  handler code. Three order-free steps: sum raises and lowers; stop at 0 and at CAN'T AFFORD
  (anything beyond took no effect); counteracts answer what is left, only those against the total's direction
  (so a counteract never answers a counteract, and only ever answers a raise or lower that took effect). The
  cap comes before the counteracts (owner ruling): with CAN'T AFFORD at +4, bob and dan raising 3 each and
  alice counteracting 1, the raises stop at +4, the counteract takes it to +3, alice pays 1, and another round
  opens. The mirror holds for lowers cut at 0. `SplitShakeUpMove` turns a stepper
  value into its certain and conditional parts. Unspent tokens are split evenly with each player capped at
  what they committed; the remainder goes to most committed, then most pool, then best rank, then player id.
- **Schema (migration 066).** `shake_up_spends` gains `round` and `extra`. New `shake_up_picks`
  (one row per spend, round, player; `UNIQUE (spend_id, round, player_id)`) and `shake_up_rounds` (what each
  round started and ended at). `shake_up_spend_passes` and `shake_up_cost_adjustments` are dropped. The
  down migration rebuilds both and round-trips.
- **Handlers** (`handler/shake_up_rounds.go`): `ShakeUpPick`, `ShakeUpWithdraw`, `resolveShakeUpRound`.
  Every pick, withdraw and resolution runs in one `deps.InTx` under `LockShakeUpSpend`
  (`FOR NO KEY UPDATE`; never the games row, never `FOR UPDATE`) and re-reads the spend, round, picks and
  pools through the transaction's `q`. The last pick resolves the round in the same transaction. Events go out
  through the held manager, so after commit. A duplicate pick hits the unique index and is mapped to 409.
- **Window state is derived, not stored.** The window is closed when nobody is pending in the spend's current
  round. Nobody is pending between rounds because the last pick resolves the round in the same transaction.
- **Stale-round guard.** Pick and withdraw bodies carry the `round` the client saw; a mismatch is a 409. A tab
  that was looking at round 1 can't pick into round 2.
- **Withdraw is its own route**, not a replacing pick. A replacing pick would let a second pick from the same
  seat mean two things (new pick vs. refused duplicate), and the one-row-per-player index is what makes two
  racing picks safe. Withdraw deletes the row and puts the player back in the who-line.
- **Hidden information.** An open round's picks reach nobody but the picker, through `GetShakeUp`, the
  WebSocket and the action log. Resolved rounds are public in full.
- **Log.** One line per round (`shake_up.round`), written when the round resolves. "Round N:" appears only
  when a second round opens (or this is the second); the "never spent" explanation appears only when tokens
  were in fact kept.
- **Client, minimum to compile.** `frontend/src/lib/api/shakeup.ts`, `ws.ts` and `ws-handlers.ts` swapped to
  the new calls and events; `ShakeUpView.svelte` was rewired just enough that `make check-fast` passes (its
  three buttons pick -1 / 0 / +1). The real screen is `shakeup-react-screen`.

## API (for the screen session)

Routes, all under `/tables/{id}/shake-up/`:

- `POST pick` body `{spend_id, round, move}`. `move` is the stepper: `+n` raises the extra cost, `-n`
  lowers it, `0` lets it stand. The part that runs past an end of the line (below 0 extra, or past
  `cant_afford`) is a counteract, worked out by the server. `|move|` can't exceed the picker's pool.
  Response `{pick, resolved, round?, next_round?}`: `pick` is the caller's own `ShakeUpPickView`;
  when `resolved` is true the last pick was this one and `round` (every pick revealed) and `next_round` come
  with it.
  - 400: `round < 1`, or `move` outside int16 range. 403: caller is the spender. 409: stale round, window closed, caller holds no tokens,
    already picked, `|move|` beyond the pool.
- `POST withdraw` body `{spend_id, round}`. Response `{withdrawn: true}`. 403 spender; 409 stale round,
  window closed, or no pick to take back. After the round resolves there is nothing to withdraw (the last pick
  resolves it), so that is the 409.
- `POST commit` unchanged. `SubShakeUpTokens` now refuses to take a pool below zero (no row matches). `adjust` and `pass` are gone (404).

`GET /tables/{id}/shake-up` → `open_spend` now holds:

- `spend`, `commit_ready`, `pending_reactor_ids` as before (pending = holds a token, hasn't picked this round).
- `round` (1-based): the round being picked while `round_open`, the last round once closed.
- `round_open`: true while picks are being taken.
- `extra`: the extra cost the open round opened at; once closed, what the spender pays. Cost = `base_cost + extra`.
- `cant_afford`: the spender's remaining pool + 1, fixed for the spend.
- `rounds[]`: every resolved round, oldest first: `{round, start_extra, end_extra, picks[]}`.
- `picked_ids`: who has picked in the open round (ids only). Empty once the window closed.
- `my_pick`: the viewer's own pick in the open round, or null. Never anyone else's.

`ShakeUpPickView`: `{player_id, move, raise, lower, counter, counter_against ('raises'|'lowers'|''), spent
(null until resolved), kept}`. `raise`/`lower` are what the pick committed to; `counter` is what it only
answered, up to that many; `spent` is what took effect; `kept` is offered and never spent.

WebSocket events (all sent after commit):

- `shake_up.picked` `{spend_id, round, player_id}`: someone picked. No contents, ever, while the round is open.
- `shake_up.pick_withdrawn` `{spend_id, round, player_id}`.
- `shake_up.round_resolved` `{spend_id, round: ShakeUpRoundView, next_round}`: picks revealed, tokens
  charged. If `next_round`, round `n+1` is open with the same `cant_afford`; otherwise the window is closed.
  Token balances changed: refetch `tokens` (the snapshot carries them).

Removed events: `shake_up.adjusted`, `shake_up.passed`.

## How it was verified

All against this branch's code, on a private database (`uneasy_claude_sealed_rounds_server_a8adf5`).

- `make check-fast` passes.
- `make test-integration` on the private database.
- New tests prove they bite (fix undone, test fails, fix restored): two picks racing for the last slot resolve
  once with one log line and one charge; a late pick racing the pay; one player picking twice together; the
  sealed-pick tests from a non-picker's seat on both `GetShakeUp` and the socket.
- **Migration against a parked game.** A game parked mid-reaction on `main`'s schema (adjustments made, a
  pass recorded), then migrated by starting this branch's server on that database: the spend came up in
  round 1 with `extra` equal to the old net adjustments, no picks, everyone holding tokens pending. The down migration was round-tripped. The throwaway
  database and server are gone.
- Table tests: `TestResolveShakeUpRound` covers each case the item names, plus an order-independence property
  test and an invariants test (nobody spends more than they offered or hold; the extra stays in range).

Not run against this code: the Playwright e2e suite, and no 375px look at the screen (the screen is
`shakeup-react-screen`'s; I only kept it compiling).

## Behaviour changes to look at before merging

- **Deploy while a spend is open mid-reaction.** It lands in round 1 with no picks. Adjustments already made
  stay burned and stay in the cost (`extra` = their net, floored at 0). The passes are dropped, so every
  holder is asked again from the current cost. A tab still running the old screen across the deploy shows a stale
  Shake-Up and its next click gets a 404 until it is reloaded. The snapshot keeps empty `adjustments` and
  `passes` arrays for this release so the old screen's refresh doesn't throw a TypeError reading
  `.length`; drop both (a comment in `openShakeUpSnapshot` says when) one release after this deploys.
  Merge with the screen PR.
- A legacy spend whose `extra` is already above its ceiling (the old code let the cost climb past what the
  spender could afford) gets ceiling = `max(cant_afford, extra)`, so resolution can't clamp it downward.
- Tie-break reading: "pips remaining" is taken from each player's pool at the start of the round, since
  nothing is spent until the reveal. Worth a nod from the owner.
- The old per-tap log lines (adjusted, passed) are gone; there is one line per round.
- `shake_up_spends.extra` replaces the sum of adjustments, so anything reading `shake_up_cost_adjustments`
  (nothing left in the tree) would break.

## Open questions for the owner

None filed.

## Noticed, not fixed

- `frontend/tests/e2e/shake_up.spec.ts` and `shake_up_copy.spec.ts` still assert the old adjust/pass
  behaviour and will fail until the screen session rewrites them. (`helpers/endgame.ts` was updated: its pass
  is now a pick of 0 with `round: sp.round`.)
- `ShakeUpView.svelte` is only rewired, so the stepper, the pips and the cost line from board r21 are the
  screen item's.
- The "withdraw first" branch of the withdraw-vs-last-pick race test was never observed winning in six
  rounds; a deterministic sequential test covers that path instead.
