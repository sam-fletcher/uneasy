# Shake-Up: two announces at once

## What changed and why

`ShakeUpAnnounce` checked for an open spend, derived the turn, burned the base token and
inserted the spend as separate statements with nothing between them, so a double-tap (two
tabs, a retry) could create two open spends, burn two base tokens and post twice, stranding
the older spend. Now:

- **Migration 065** adds the partial unique index `uq_one_open_shake_up_spend_per_game` on
  `shake_up_spends (game_id) WHERE committed_at IS NULL AND abandoned_at IS NULL`. It replaces
  the plain `shake_up_spends_open_idx` (same column and predicate, so every lookup that used
  it uses the unique one; keeping both would only double the write cost).
- **The announce runs in `deps.InTx`** (`shakeUpAnnounceInTx`): open-spend check, turn,
  token read, deduction and insert all go through the transaction's `q`; the events and the
  log post go through the held manager, so only the winner posts. A unique violation on the
  new index maps to a 409 ("a spend was just announced: it's open above", worded for a player whose own other tab won) and
  rolls the token back. No extra lock; `games` is never locked. The token check now reads the
  pool inside the transaction instead of the copy the request loaded first.
- `ShakeUpAdjust`/pass/commit are untouched.

**Existing duplicates (the migration guard).** A game already holding two open spends would
fail the `CREATE UNIQUE INDEX` and so the server's startup. The migration first abandons every
open spend that is not the newest (by `created_at`, then `id`), with `final_cost` = its base
cost and `abandoned_at` back-dated to its own `created_at` (not `now()`: the turn-order query
orders by the resolution time, so a spend closed at migration time would sit at the head of
it). That is the app's own view already: it only ever sees the newest open spend, so the older
one is stranded and nothing can reach it from the UI. It posts nothing to the action log. I chose
this over failing the migration because a failing migration blocks the deploy.

Turn order: both duplicates are announced by the one player whose turn it was (a non-actor gets
a 409), so even where the back-dated spend is the last resolved one, the actor it names is the
same player the newest spend names. Nothing is left of the "turn could shift" worry except old
data from before the turn check existed.

The base token the stranded spend's spender burned stays burned (no refunds in the Shake-Up).
The migration is expected to touch zero games: dev has none and production has no game past the
Prologue.

## How it was verified

- `make check-fast`: passes.
- New `TestShakeUpAnnounce_DoubleTapTogether` (`handler/shake_up_announce_race_integration_test.go`):
  six rounds, each a fresh 3-player game, the spender's announce fired twice at once. Asserts
  one 200 and one 409, exactly one open spend, one base token burned (5 to 4), one
  `shake_up.spend_announced` post.
- **Bites on the old code:** with the old handler and migration 065 moved aside, on a separate
  private database, every round fails (two 200s, two open spends, tokens 3, two log posts).
- Migration 065 applied by hand to that database, which held a game with two open spends after
  the failing run: `UPDATE 1`, the older spend abandoned, index created.
- The read-only SELECT below against the dev database `uneasy`: zero rows.
- `make test-integration` on a private database, run on the final code: every package `ok` (`handler`, `db`, `game`, `ops` and the rest), no failures.
- **Not run:** no browser or e2e check; the UI is unchanged. `ShakeUpView.svelte`'s announce
  already catches the error into `actionError` and clears `busy` in a `finally`, so an old tab
  that double-taps across the deploy shows the 409's message and does not hang. (The same tab
  already can't double-tap: `announce()` returns while `busy`; the race is two tabs or a retry.)

## Behaviour changes to look at before merging

- No production game is past the Prologue (owner), so the migration's cleanup of existing
  duplicate open spends touches nothing there; the guard stays as a safety net. The read-only
  query that would find such games, should it ever be wanted:

```sql
SELECT game_id, count(*) AS open_spends, array_agg(id ORDER BY created_at, id) AS spend_ids
FROM shake_up_spends
WHERE committed_at IS NULL AND abandoned_at IS NULL
GROUP BY game_id
HAVING count(*) > 1;
```

- A losing announce is now a 409 with the message above; the old duplicate-announce 409
  ("an open spend exists (#n) — commit it first") is unchanged for the non-racing case.

## Open questions for the owner

None.

## Noticed, not fixed

- `validateShakeUpAnnounceTarget` (target ownership, break marginalia, claim-title) still reads
  outside the transaction, so a target that changes between that read and the insert is only
  caught at commit, which already re-checks. Left as it was.
