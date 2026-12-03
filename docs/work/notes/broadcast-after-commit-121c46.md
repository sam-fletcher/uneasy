# Broadcast after commit — hand-over note

Branch `claude/broadcast-after-commit-121c46`. Item: `next/broadcast-after-commit.md` (deleted here).

## What changed and why

A route's effect helpers (break an asset, take one, post to the log) write a row and broadcast it in
one function. Inside a transaction the broadcast went out before the commit, so a statement failing
later, or the commit itself, left other players' boards showing a change that rolled back (a torn note,
a destroyed asset) until they reloaded.

- **`PlanDeps.InTx` hands its callback a held manager** (`handler/tx.go`). Its callback is now
  `func(tx *PlanDeps) error`: `tx.Q` is the transaction's queries, `tx.Manager` a `hub.Held` stand-in.
  Every event is sent, in order, once the commit succeeds, and dropped if anything fails. It shadows
  the embedded `db.Store.InTx`, so every `deps.InTx` caller had to change and none can forget. Handlers
  that hold a Store and a Manager apart use `inTx(ctx, s, manager, fn)`. `db.Store.InTx` stays as the
  hub-free primitive (accounts, password resets, dev tools: transactions that announce nothing).
- **Nesting.** An InTx on `tx` (inside another) is a savepoint of the outer transaction: `db.Store.InTx`
  now hands off to `Queries.InTx`, which begins on the pool when the Store is pool-backed and opens a
  savepoint when it is bound to a transaction (`WithQ`). Before, it always began a second pool
  transaction: its rows outlived an outer rollback, and taking a lock the outer one held would wait
  forever (Postgres can't see that deadlock, since both are this server's). Its events wait on the outer
  hold: `Hold` on a held Manager returns a Held that releases into the outer one. `Hold` on a nil Manager
  is safe. Pinned by `TestInTx_NestedIsASavepointOfTheOuterTransaction` (the inner transaction takes
  the plan's row lock the outer holds, and its post rolls back with the outer), the nested-release
  integration test and a `hub` unit test.
- **The places the item named:** the Make War join and payments now pass `tx` (their tears, grants,
  destructions and posts were going out before the commit); Make Introductions' `materializeDraftPeer`
  gets `tx.Manager` in all three routes; the Liaise and delay-reveal after-commit lists
  (`afterCommit`, renamed `afterWrites`) now run as the transaction's last step on `tx`. That keeps
  each step reading the board after every write, as before, and puts their broadcasts behind the one
  mechanism; their log posts now commit with the writes instead of after them.
- **Beyond the item**, the guard found more transactions announcing early: the prologue choice, the
  closing-ready and track-done routes, the no-decision auto-resolve, table create/join (the main
  character's `asset.created`), and prepare-plan's `commitStepFive` (a plan's `OnPrepare`). All now go
  through `inTx`; `commitStepFive`'s `write` takes `tx *PlanDeps`.
- **Tried and dropped: a savepoint around `EmitSystemPost`'s insert inside a transaction.** Its doc says a
  failed log post never rolls back the change, which isn't true inside a transaction (one failed statement
  aborts it in Postgres). A savepoint fixed that but cost two round trips per post: the prologue claim
  went from 23 statements to 31 and failed `TestRecordPrologueChoice_QueryBudget` (about +200 ms at
  production's ~25 ms a trip). The failure it guards against is a bad row anchor, which `logRow` already
  prevents, and the prologue and Make War already post inside transactions. Filed under "Noticed, not
  fixed".
- **Hand-rolled after-commit broadcasts** (Propose Decree's join/decline-council, Propose Duel's setup
  and bouts, Liaise keep-secret and advance) are unchanged: they broadcast after `InTx` returns.
  Their callbacks just take `tx` now.
- **The guard**, `handler/broadcast_after_commit_test.go`: type-checks the package and fails when a
  closure handed a transaction (a `*dbgen.Queries`, or anything carrying a `*hub.Manager`: InTx's `tx`,
  `*hfTx`, an `afterWrites` step) uses a variable from outside itself through which a `*hub.Manager`
  can be reached at any link of a selector chain (`deps.Manager.Get(id)`, `deps.Q`, a manager
  parameter, a map or slice of Managers, a package-level one), or calls a function value built outside
  it; and when a transaction is handed a method value whose receiver can reach a Manager. About 5 s.
  `TestTransactionGuardRefusesEachShape` runs it over a fixture with one example of each shape.
  **What it can't see**, written in its comment: a Manager behind an interface or a func-valued field;
  a named function handed or called that reaches a Manager other than through its arguments (only a
  package-level Manager could, and there is none); a transaction opened without a closure (none
  exists).

### Every transaction, and what it broadcasts inside (now held unless noted)

| Opened by | Where | Inside the transaction |
|---|---|---|
| `deps.InTx` | Make War `join-war`, `pay-battle-cost` | tears, secret grants, destructions, leverage, surrender, their posts (moved from before the commit) |
| `deps.InTx` | Make Introductions `introductions-arrival`, `-mar`, `-marginalia` | `asset.created` + post (moved from before the commit); mar's tear, delayed arrival and log lines (`afterWrites`, moved from after it) |
| `deps.InTx` | Liaise `share-choice`, `redelay-reveal` (+ `/reveals/{id}/submit` for the redelay) | grants, tears, takes, leverage, updates, reveal events, follow-up plan, plan resolved, log lines (`afterWrites`, moved from after the commit) |
| `deps.InTx` | `/reveals/{id}/submit` delay face | `reveal.submitted`, `reveal.complete` (`afterWrites`, moved from after) |
| `deps.InTx` | Host Festivity `hfRunLocked` | every festivity effect (already held by hand; now through InTx) |
| `deps.InTx` | Liaise keep-secret/advance, Decree join/decline/create-asset, Duel setup/bouts, Chronicle mar, Propaganda and Rumors asset writes | nothing; they announce after the commit by hand |
| `inTx` | prologue choice, closing ready, track done, auto-resolve; table create/join; `commitStepFive` (prepare-plan, refresh-assets) | prologue effects and posts, phase/step changes, `asset.created`, a plan's `OnPrepare` (moved from before the commit) |
| `db.Store.InTx` | accounts, password resets, assets, dev tools, prologue ranking, prologue heart commitments (`prologue_committed_hearts.go:194`), rolls, scenes, `enterPrologueRanking`'s first step | nothing (the guard checks they reach no Manager) |
| `Queries.InTx` (savepoint inside a transaction) | `hfClearPendingDuel` | nothing; its caller announces with the Manager it was handed |

## How it was verified

All against this worktree's code, on the private database `uneasy_claude_broadcast_after_commit_121c46`:

- `make check-fast` and `make test-integration` (whole suite), on the final, rebased code.
- New integration tests (`handler/broadcast_after_commit_integration_test.go`), using a test-only
  `failTxAfterCallback` that fails a transaction after its callback has run:
  - eight routes (Make War join and payment, Liaise share-choice and redelay, the delay-face reveal,
    Make Introductions mar/arrival/marginalia), each driven over HTTP twice: forced to roll back after
    all its effects (no event reaches a hub subscriber, the board is unchanged), then for real (the
    event types arrive once each, in exactly the order recorded from `origin/main` before the change);
    The forced rollback counts its hits and each case asserts exactly one, so a request that failed
    somewhere else can't pass as a rollback;
  - the mechanism: a later failing SQL statement announces nothing and rolls the post back; a nested
    InTx releases only with the outermost commit; a nested InTx is a savepoint of the outer one.
- **Each new test bites:** with the Make War join and the closing-ready route put back to the outer
  manager, the guard names both; with `deps.Manager.Get(plan.GameID)` broadcasting inside the Make War
  join's transaction, it names that line; with the map case removed from `reachesManager`, the fixture
  test misses `r.byGame[1]`. With `Store.InTx` beginning on the pool again, the savepoint test times
  out on the outer transaction's lock. With `PlanDeps.InTx` handing out the real manager instead of the held
  one, all eight route cases and both mechanism tests fail ("a rolled-back request announced its effects").
  The new `hub` unit test pins nested holds.
- e2e against this worktree's own server (`make build`, private database): make_war,
  clandestinely_liaise, clandestinely_liaise_secret_text, make_introductions, host_festivity,
  propose_decree, propose_duel: 80 passed.
- And: prologue_claim, prologue_screens, start_prologue, lobby_invite, player_join, table_shell,
  profile_tables, prep_copy, plan_rows, play_steps, seek_answers: 42 passed.
- Not run against this code: the remaining e2e specs (other plans' screens, chat, shake-up and the
  like), whose transactions this change doesn't move.

## Behaviour changes to look at before merging

- Events from these transactions now reach other tabs a few milliseconds later (after the commit
  rather than during the transaction), in the same order. No payload changes.
- **A failed log post inside a transaction now fails the whole action with a 500** for Liaise
  (share-choice, redelay), the delay-reveal face and the Make Introductions mar. Before, those posts
  ran after the commit, so a failed post was dropped and the change stood. Now one failed statement
  aborts the Postgres transaction, and the change rolls back with it. The prologue, Make War, Host
  Festivity, Make Introductions' arrival and marginalia, and prepare-plan (a plan's `OnPrepare`)
  already posted inside their transactions, so they already worked this way.
  `logRow` keeps the one known cause (a bad row anchor) away; see "Noticed, not fixed".
- **The timestamp on those log lines is the transaction's start time.** Postgres' `now()` is fixed
  when a transaction begins, so the lines share the timestamp of the change, not the moment after the
  commit. A difference of milliseconds; their order in the log is unchanged.
- They commit with the change: no log line for a rolled-back change, none lost to a crash between
  commit and post.
- A nested InTx is now a savepoint, not a second transaction (see "Nesting"). No route nests one
  today, so nothing a player does changes.

## Open questions for the owner

None.

## Noticed, not fixed

- `EmitSystemPost` inside a transaction: a failed insert aborts the transaction, though its doc says a
  failed post is only dropped. True before this change for the prologue, Make War and Host Festivity;
  now also for the Liaise, delay-reveal and Make Introductions log lines. `logRow` keeps the known cause
  (a bad row anchor) away. A savepoint fixes it at two round trips a post (see above); worth it only if a
  failure is ever seen.

- Two InTx names: `inTx(ctx, s, manager, fn)` for handlers holding a Store and a Manager apart, and
  `PlanDeps.InTx`. One could go if those handlers built a `PlanDeps`; left as is to keep this diff
  mechanical.
