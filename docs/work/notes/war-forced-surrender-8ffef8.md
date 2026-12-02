# Make War: a break of the payer's last asset is a surrender

Branch `claude/war-forced-surrender-8ffef8`. Supersedes #221 (closed as over-engineered) and
the tracker item `war-cost-waived-with-nothing-left`, which this PR deletes.

## What changed and why

The owner's ruling (2026-12-02, private rulings file, Make War): a cost-of-battle payment that
leaves the payer with nothing is a surrender. The owner then dropped the "payer already owns
nothing" case: it can't happen, because the war gates rank above plan resolution in
`ComputeRowState` (each row's costs are paid before its plans resolve) and the main-character
replacement gate sits just below plan resolution (a player who loses everything in a plan
conscripts a new peer before the next row's costs). The only way to reach nothing is the payment
itself. So this is small: everything happens inside the payer's own pay request, with no new table,
no migration, no new log concept and no write on a read.

**Server** (`handler/plan_make_war_payments.go`, `db/queries/wars.sql`)
- The pay route is one transaction under the war's lock, carried over from #221 and nothing else
  of it: `LockWarForPayment` (`FOR NO KEY UPDATE` on `wars`, never `games`), `mwPayBattleCostInTx`
  with the turn-order and owed-opponent checks read after the lock, `mwPayRefusalError` /
  `errMwPayResponded`. The lock makes "would this break leave nothing?" and the break itself one
  step, and stops two taps paying twice (before: both passed the owed check and broke an asset, and
  the second then tripped the ledger's unique key with its break already committed).
- After the lock, a `break_asset` without `surrender: true` is refused with a 409 when the payer owns
  exactly one live asset and the picked marginalia is its last intact one (`mwBreakDestroysLastAsset`).
  Leverage never destroys, so it is never forced. With `surrender: true` the payment lands and the
  existing `mwApplySurrender` runs (payer loses the war; claims on a payer with nothing are skipped).
  No log line changed.

**Client** (`plans/war/BattleCostForm.svelte`, fed by `CostOfBattle.svelte`)
- A `liveAssetCount` prop (cost mode only; a joiner's entry payments never carry a surrender).
  When the picked break would tear the only asset's last note, "Surrender after this payment" is
  ticked and locked with "This break destroys your last asset, so you surrender."
- The server decides; the form mirrors it. A stale form gets the 409's reason in the error line.
- A watcher's copy is an empty form (it carries no pick), so it never shows the lock; no grey
  variant was needed.

## How it was verified

- `make check-fast`: passes. `make test-integration` on a private database: passes (the whole suite
  ran before the nothing-owned case was dropped; the Make War tests were rerun after).
- New integration tests (`plan_make_war_forced_surrender_integration_test.go`), each run against
  `main`'s pay handler first. Two fail there as they should (the last-asset break lands without
  surrender; two taps give a 200 and a 500, the break having committed without its ledger row). The
  third, "a break that leaves something is free", passes on `main` by design: it guards against
  refusing too much.
- Browser at 375px on a private server, with a `main` build on the same database for "before":
  the payer with one asset at one note, the bystander's copy, and a stale form (a second asset taken
  while it was open) showing the 409's reason.
- Not run: e2e (no spec covers a forced surrender). The lock itself needs a click on the picker, so
  it is browser-checked, not unit-tested.

## Behaviour changes to look at before merging

- A break of the last asset without `surrender` used to land; it is now a 409. A tab older than
  this deploy shows the 409's reason. No migration; no stored-state change.

## Open questions for the owner

None.

## Noticed, not fixed

- A payer whose only live assets are blank (no marginalia) and who has no two un-leveraged assets
  has no legal payment, so the row still sticks for them. Rarer still.
- A joiner's entry payments (`/join-war`) can't carry a surrender, so a joiner with one asset who
  pays by breaking it ends with nothing without surrendering. Out of this ruling's scope as briefed.
