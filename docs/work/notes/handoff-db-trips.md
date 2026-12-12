# Fewer database round trips between a hand-off and the next step

## What changed and why

The page draws the next step only when `row_state.changed` arrives, and the
server does its database work first. Production pays about 25ms per round trip,
so the wait is the length of that serial chain. Server only; nothing a player
sees changes except how soon it arrives.

Round trips before `row_state.changed`, counted on a 5-player game. The
milliseconds are trips × 25ms: **a model of production, not a measurement of
it.**

| Hand-off | before | after |
|---|---|---|
| Row advance across a ranking update (3 plan tokens) | 76 (~1.9s) | 24 (~0.6s) |
| Row advance across a ranking update (no tokens) | 70 (~1.75s) | 24 (~0.6s) |
| Turn end that advances the row, by Refresh | 30 (~0.75s) | 22 (~0.55s) |
| Turn end that advances the row, by preparing a plan | 37 (~0.9s) | 28 (~0.7s) |
| Turn end that starts the row's next plan (Seek Answers) | 34 (~0.85s) | 29 (~0.7s) |
| Turn end that starts the row's next plan (Make Introductions) | 31 (~0.8s) | 26 (~0.65s) |
| A plan resolving (Exchange Courtiers forfeit) | 27 | 27 (not touched) |
| A scene ending | 9 | 9 (not touched) |

- **Ranking update** (`handler/ranking.go`): rankings, tokens and roster are
  read together; names come from the roster (was one read per name, 15–18 of
  them); the board is one upsert (was 15, then a re-read).
- **Its log lines and "Row N begins"** go in one insert (`writeSystemPosts`,
  `handler/posts.go`). If that statement fails, each line is posted alone, so a
  refused line still costs only itself.
- **Focus pass** (`handler/turn.go`): the "passes the focus" line and the
  row-advance checks' reads go out together (was seven trips in turn).
- **Step five** reuses the game row and the acting player it has already loaded.
- **`row_state_trips`** is a new field on the dev `db trace` line: the trips
  spent before the row state went out. `trips` alone counts work after the
  broadcast too.

**Rejected:** a pgx batch for the writes. Neither pool tracer sees batches, so
the dev count would under-report and the database-failing alert would miss
their errors. Multi-row statements need neither.

## How it was verified

All against this branch, on private databases.

- `make check-fast`: passed.
- `make test-integration`: passed.
- New trip budgets (`handler/handoff_trip_budget_integration_test.go`) all fail
  on `main`'s code (plus the new counter) with the "before" numbers: 30, 37,
  74 (two tokens) and 34.
- `handler/row_advance_announce_integration_test.go` pins the order of the
  socket messages and log lines across a ranking update. It passes on `main`
  too, and the stored lines (code, text, severity, row, data) are identical on
  both.
- e2e: the whole suite, 435 passed (the failures `fixtures.spec.ts` expects included), `step_handoff.spec.ts` and the specs that pass turns, advance rows and resolve plans among them.
- No screenshots: nothing visible changes.
- **Not run:** anything against production. The figures above are a model.

## Behaviour changes to look at before merging

- The ranking board is now written all at once. A failure part-way used to leave
  some slots written; now it leaves none.
- The lines of one ranking update share a `created_at`. The chat orders by id,
  so their order is unchanged.
- `requireTurnEndOpen` judges the row state from the game row the request has
  already loaded, not a second read a few statements later. Step five still
  re-checks under the game's lock, and passing focus is still a conditional
  update.
- No WebSocket or API shape changes: tabs open across the deploy are unaffected.

## Open questions for the owner

None.

## Noticed, not fixed

- `loadRowStateReads` (`handler/row_state.go`) sends seven reads at once,
  unbounded, while `loadGameStateReads` caps itself at `gameStateFanOut` (4).
  With a 4-connection pool the seven take two trips, not one. The new fan-outs
  here use four or fewer.
- Follow-ups filed in `next/`: `hand-off-step-five-recheck.md` and
  `hand-off-plan-resolve-trips.md`.
