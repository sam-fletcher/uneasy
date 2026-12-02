# war-cost-waived — hand-over note

Branch `claude/war-cost-waived-3fd632`. Built from
`docs/work/next/war-cost-waived-with-nothing-left.md` (deleted), on the owner's
ruling of 2026-12-01: a cost-of-battle payment owed by a payer who owns no live
assets is waived, and the log says they had nothing left to give.

## What changed and why

**The waiver is derived, never stored.** `mwCostsForWar`
(`handler/plan_make_war_costs.go`) splits a war's unpaid (payer, opponent) pairs
into *owed* and *waived*, counting a payer's live assets with `mwClaimableAssetCount`,
the count surrender claims already use. `mwOutstandingCostsForWar` returns only the
owed pairs, so every reader agrees without being told: the row-state gate and Waiting
On, the advance gate, the pay route, the peace routes, the join window, `GET /wars`
and the `war.battle_cost_due` event. The payer is untouched in `war_participants`:
same side, same peace vote, same claims. Only the payment drops out.

**The log line posts once, in play order.** Migration 065 adds `war_cost_waivers`, one
row per (war, row, payer, opponent). `PostWarCostWaiver` claims the pair and inserts the
post in **one SQL statement** (a CTE: `INSERT … ON CONFLICT DO NOTHING RETURNING`, then
`INSERT INTO scene_posts … FROM claim`): the post exists exactly when the caller's claim
landed, two readers can't both post, and a failed post can't leave a claim with no line.
The table never decides who owes; it only records that the line was posted.

`mwSettledOutstandingCosts` is the one pass that returns the owed pairs and logs the
waivers the table has *reached*. It runs in `warConflictGate` (every row-state
computation, so every state load) and in the advance gate:

- **Play order.** Only waived pairs *ahead of the first owed pair* in a war are logged
  (`mwCostsForWar`'s `reached`), and only for the front war: wars are taken oldest first
  and a younger war's waivers wait until no older war owes. Logging a waived payer's
  pairs earlier could be false: an earlier payer who surrenders hands spoils to the
  waived payer (spoils come before costs), who then owes after all. A test plays that.
- A game parked with a stuck payment unsticks on its next state load, and the line is
  posted then.
- Open tables see the line live whoever wins the claim: the hub rides on the request
  context (`WithHubManager` middleware in `cmd/server/main.go`, and `broadcastRowState`
  sets it too), and the winner broadcasts the post it inserted. A reader with no hub in
  its context (a background scan) still saves the line; it shows on the next load.
- Waiting On skips the waived payer; with two wars it moves to the younger war once the
  older has nothing owed.

**Nothing is logged inside a transaction, and a deadlock is gone.** The join and step 5
(`commitStepFive`) read the row state inside their own transactions and can still be
refused and roll back. `mwSettledOutstandingCosts` therefore logs nothing when its queries
are transactional (`dbgen.Queries.InTx`, a hand-written helper in `db/gen/in_tx.go`):
a line broadcast before a rollback would stay on open tables and be posted again by the
next reader. The `broadcastRowState` each route runs after commit does the logging.
Before that, the join's in-transaction claim deadlocked with a reader's (the join holds
`FOR UPDATE` on the war; the reader's claim waited on the war row for its foreign key
while the join's claim waited on the reader's uncommitted entry; the join answered 500).
Migration 065 still has **no foreign key to `wars` or `players`**, so it can't return if a
future transactional caller forgets; only `game_id` references `games` (cascade).

**The pay route is one transaction under the war's lock** (`mwPayBattleCostInTx`,
`LockWarForPayment`: `SELECT … FOR NO KEY UPDATE` on the war row, never the game row).
Before, the asset break, the ledger row and a surrender were separate commits, so a
reader between them saw the payer's last asset gone and the payment unpaid, and would
have waived a payment that was being made. It also serialises two taps of the button
(by reading the code; no test drives one). It has its own refusal error
(`mwPayRefusalError`, always 409).

**A torn read, found by the race test.** The unpaid list and the asset count are
separate statements. A payment that commits between them showed the asset gone with the
pair still unpaid. `mwDropPaid` re-reads the ledger for payers found to own nothing;
the count came last, so a payer who owns nothing *because of* that payment has its
ledger row by then.

**No frontend change.** The payment screen, "To pay this row, in order" and the Waiting
On bar all render the server's outstanding list and acting ids.

Log line: `<payer> had nothing left to give, so the cost of battle against <opponent> is
waived.`, severity default, `plan.make_war`, anchored with `logRow(game)`. Both names go
through `playerDisplayName`, which is `playerMark` over the player's name, as the pay
line's is. It carries no player-typed text, so no `curlyQuote`.

## How it was verified

- `make check-fast`: passes.
- `make test-integration` on a private database: passes (see the PR).
- New file `handler/plan_make_war_waiver_integration_test.go`, nine tests. The first
  five failed on `main` before the change; the last three failed against the earlier
  versions of this branch. They cover: last asset breaks on the first of two payments; a
  payer who owns nothing at the start (also refused if they try to pay, still votes on
  peace); two wars with the waiver in the older; 12 concurrent readers post each line
  once; readers hammering the table while the payment lands post exactly one line; an
  outsider joining while others load (no deadlock: it answered 500 before); a waived
  payer who is a claimant and later seizes spoils is never logged waived; a plain GET
  that finds a waiver logs it live to an open table.
- Each guard bites: removing `mwDropPaid` fails the landing test (6 of 15 runs); removing
  the old claim check failed the concurrent-load test (5 of 5); removing the play-order
  rule fails the surrender test; skipping the broadcast fails the live test; settling inside a transaction fails the
  refused-join test.
- 375px screenshots as the payer, an opponent and a bystander, before (a server built
  from `main`) and after, on dev-seeded games (taken on the first version; the screens
  render the same owed list and are unchanged by the later fixes).
- **Not run:** the Playwright e2e specs; a double tap on the pay button; more than five
  players; a join racing a *commitStepFive* state read (only the join's own state read).

## Behaviour changes to look at before merging

- **A migration (065).** One-way door: it only adds a table, but a database at version 65
  won't start an older server, so a rollback needs the down migration run first.
- **A parked game unsticks on its next state load**, and the waiver line is posted then,
  against the row being played.
- A waived payer is no longer offered the payment screen, and is refused (409) if they
  call the route. They stay in the war.
- A younger war's waived payments are logged when that war reaches the front, one war at
  a time, in play order. It follows the one-step-at-a-time ruling but no ruling names it.

## Open questions for the owner

None filed.

## Noticed, not fixed

- `/join-war` by an outsider who owns no asset can't pay and is refused; nothing says so
  in the war panel beyond the usual error. Not part of this ruling.
- Surrender (`mwApplySurrender`) now runs inside the pay route's transaction, so its
  events broadcast before commit, as `store.go` already notes for every `InTx`.
- `RULINGS.md` (private) says "As built, the payment couldn't be made"; it could now
  cite this PR.
