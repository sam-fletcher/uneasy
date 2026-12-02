# Decree council list names the leveraged asset

Branch `claude/decree-council-asset-08b7f4`. Item: `decree-council-line-names-the-leveraged-asset`
(deleted), plus the answered question `decree-join-one-asset-or-more` (deleted; the owner ruled on 2026-12-02
that a joiner leverages exactly one asset, recorded in RULINGS under Propose Decree).

## What changed and why

- **Server records the asset.** `ProposeDecreeResolutionData.CouncilLeverage` is a list of
  `{player_id, asset_id}` in the existing resolution-data JSON (`council_leverage`, omitted when empty), so
  no migration. `join-council` appends one entry per joiner, after the asset is leveraged. A list of pairs,
  not a map: JSON map keys are strings and the pair mirrors how the rest of the blob is shaped. The
  `len != 1` refusal and its error text are unchanged.
- **Who gets a name.** Only joiners. The preparer, players above them and the monarch's owner are
  auto-seated and never get an entry; the signatory keeps its mark; declined players are untouched.
- **Council list.** `decree/CouncilRoster.svelte` draws `lyn · leveraged *The Salt Ledger*` with the shared
  `AssetName` (no hand-rolled italics), looked up by id in the table's assets. `decreeScene` carries a
  `councilAssetByPlayer` map from the new field.
- **Later changes to the asset.** The line shows the asset's *current* name, so a rename shows. Taken or
  broken: same asset id, so the line is unchanged (the roster names the asset, not its owner). Destroyed: the
  table's asset list no longer holds it, so the line falls back to the joiner's plain name rather than a "?".
- **The deploy.** A game parked mid-council has joiners with no entry: their line is the name only, no
  error (component test). A tab on the old client ignores `council_leverage`: the "before" screenshots below
  are the old build reading data that has the field.
- The leveraged asset is public (marked leveraged and broadcast already), so nothing is masked.

## How it was verified

All against this worktree's code, on private databases (`uneasy_claude_decree_council_asset_08b7f4`, and a
`_srv` one for the server), dropped afterwards.

- `make check-fast`: pass.
- `make test-integration` (whole suite): pass. New: `TestProposeDecree_JoinCouncil_MintsAndCleansUpDice`
  now asserts the recorded pair (and no entry for the auto-seated), and
  `TestProposeDecree_JoinCouncil_TwoJoinersKeepTheirOwnAsset` joins two players in turn.
- New component test `decree/CouncilRoster.test.ts` (svelte/server `render()`): a joiner's line, an
  auto-seated line, a legacy joiner with no entry, a rename, and an asset gone from the list.
- Both new tests **bite**: removing the recording line fails the two Go tests; reverting the roster fails two
  of the component tests.
- e2e against my own server (port 8171): `propose_decree.spec.ts` and `make_war.spec.ts` (the two decree
  specs plus the one that matches "decree" in its helpers), 36 passed.
- 375px as the joiner (lyn), the preparer who is also the signatory (ravi) and a bystander who declined (mo),
  on game 38 seeded with `plandriver`, and the joiner's view on a `main` build against the same database for
  the "before".

**Not run:** a real phone; a game parked from before the field existed on a live database (covered by the
component test and by the old build reading new data, not by an old row).

## Behaviour changes to look at before merging

- A joiner's line in "The council" now reads `lyn · leveraged *The Salt Ledger*`. Nothing else on the
  screen changes.
- A destroyed asset drops its name from the line (see above). If the owner would rather the name outlive the
  asset, the server would have to store the name too.

## Concurrent joins (asked about in the brief)

The join route reads, modifies and saves the resolution data with no lock, and **two joins at once do lose a
write**: reproduced 12 of 12 with a throwaway test. The loser loses their whole seat, not just the asset
line, and keeps a leveraged asset and a minted die. That predates this PR and is not a one-line fix, so I did
not touch the locking; it is filed as `next/decree-council-joins-can-lose-each-other.md`. The new field adds
nothing to it (it is written in the same save as the seat).

## Open questions for the owner

None. (The "one asset or more" question was answered; its file is deleted here.)

## Noticed, not fixed

- The concurrent-join write loss above; `decline-council` has the same shape.
- The throwaway reproduction was deleted, not kept: it fails by design until the lock lands, so the item says
  how to write it.
