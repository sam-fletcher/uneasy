---
title: "Prologue tiles get stable IDs; claims store the ID, not the name"
order: 98
---

A Prologue claim is stored by the tile's display name: `prologue_choices.choice_name`
and `prologue_extra_peers.title_name`, both looked up through `FindPrologueChoice`
(`game/prologue_sheets.go`). Renaming a tile therefore needs a data migration (073), and
a rename without one leaves claimed tiles reading as open (August, commit 71d244d6). The
owner expects to keep adjusting tile names, and the card fix in #376 showed that cards
change too. So neither the name nor the card pair can identify a tile.

**The change.** Every tile gets a fixed ID that never changes and is never shown. Its
name and cards become ordinary properties of it.

- Titles already have IDs (`game/succession.go:12`, e.g. `TitleFavoredHeir =
  "favored_heir"`), used for succession. Give Hailing From and Laws & Rumors the same
  kind, taken from today's names (`"seaside"`, `"selfish_law"` and so on). An ID may
  drift from a later name ("Underground" can stay `"inland"`); a comment beside the
  sheets says IDs are never renamed.
- A migration moves both tables from names to IDs, mapping every current name. Decide
  in the brief what happens to a row whose name matches no tile (pre-August orphans):
  map the old names too, or leave the row unmatched as it is today.
- Everything that carries a tile name across the wire carries the ID instead:
  - the claim request (`frontend/src/lib/api/prologue.ts:36`,
    `ClaimChoiceModal.svelte:286`);
  - the extra-peer request (`prologue.ts:94`, `ClosingStage.svelte`);
  - the claim list and its WebSocket events (`frontend/src/lib/api/types.ts:147`,
    `lib/prologue/claimApply.ts`);
  - the tile key in `PrologueView.svelte` (`sheet::name`, and `data-tile-key`, which
    the e2e specs select by).

  Server side, check `handler/prologue.go`, `prologue_committed_hearts.go` and
  `prologue_ranking.go`.
- Done when renaming a tile, or changing its cards, is a one-line Go change with no
  migration, and a test pins that every tile in all three sheets has a unique,
  non-empty ID.

**Not included:** the asset and marginalia suggestion pools. A picked suggestion
becomes the player's own text, and the pools are matched by text only to avoid
offering a duplicate, so renaming an entry there is already safe.

**Deploy:** this is a one-way door. Tabs open on the old code will send names after
the deploy. Say in the brief whether the server accepts both for one release or
refuses with a reload prompt. It changes both the server and the client, plus a
migration and the API shape, so it is open work: Sonnet at extra-high.

Start after #377 (five tile renames, migration 073) has merged.
