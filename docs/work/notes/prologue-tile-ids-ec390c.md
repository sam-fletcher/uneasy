# Prologue tiles get fixed IDs (claims store the ID, not the name)

Branch `claude/prologue-tile-ids-ec390c`. Tracker item `prologue-tiles-stable-ids` (deleted). Reworked once after review: the first version kept the name columns, a dual-field wire and triggers for a rolling deploy; the owner ruled that a deploy may cost a player a refresh or a second tap as long as nothing is lost or written wrong, so the schema now changes in one step.

## What changed and why

A Prologue claim was matched to its tile by display name, so every rename needed a data migration (073 was the latest; a rename in August without one left claimed tiles reading as open), and a card change (#376) showed the card pair cannot identify a tile either. Every tile now has a fixed, never-shown ID and a claim stores it. Renaming a tile, or changing its description or cards, is a one-line edit in `game/prologue_sheets.go`.

- **IDs.** `PrologueChoice.ID` on all three sheets. Titles reuse the ADR-007 ids exactly (`monarch`, `favored_heir`, …); Hailing From and Laws & Rumors take the IDs the brief fixed (`capital` … `cliffs`, `selfish_law` … `fresh_rumor`), checked against sheet order. A comment beside the sheets says IDs are stored and never renamed. `FindPrologueChoiceByID` is the only lookup; the by-name one is gone. `TestPrologueTileIDs` pins non-empty and unique-per-sheet; `TestPrologueTileMatchSurvivesRename` renames a tile and changes its cards in a test copy of the sheet and shows an ID-made claim still resolves.
- **Law or rumor** is a `Kind` field (`law` / `rumor`) on the Laws & Rumors tiles, sent in the sheets payload and read by the server's `isLawChoice` and the client's `isLawTile`. Before, the server tested the name for "law", which a rename could have flipped; an ID that parses to a meaning would be no ID.
- **Migration 074** (`db/migrations/074_prologue_tile_ids.*`) converts in place. `prologue_choices.choice_name` and `prologue_extra_peers.title_name` become `tile_id`, and their unique constraints (019, 025) carry over, renamed to match. Pass 1 turns every current name into its ID; pass 2 does the same for the six pre-073 names (`Visiting Royal`, `Favored Heir`, `Deep Inland`, `Somewhere Inland`, `Somewhere Lush`, `The Frozen Land`) only where the game does not already hold that ID, and `DISTINCT ON` lets just the earliest of two old names for one tile (`Deep Inland` and `Somewhere Inland`) take it, so the unique constraint cannot trip and stop the server booting. A row that matches nothing keeps its old text: unmatched and invisible, as today. Nothing is deleted and nothing is NULL. No stored functions or triggers. The name → ID lists are a frozen snapshot, never kept in sync with the sheet (the header says so). Down turns each ID back into the tile's name of the day (guarded the same way), then renames the columns and constraints back. squawk's two `renaming-*` rules are ignored in place with a reason.
- **Wire.** One name everywhere: `tile_id`. The claim request, the extra-peer request (`tile_id`, not `title_id`), the claim list, `GET …/ranking-state`'s extra peers, the claim POST reply, and the `prologue.choice_claimed` and `prologue.extra_peer_created` events carry only `tile_id`. A request without it is a 400 ("tile_id is required"); an ID that is not a tile on that sheet is a 400 ("no such prologue choice" / "unknown title").
- **Client.** Keys on ids only. The tile key in `PrologueView` (`sheet::id`, `data-tile-key`, DOM ids) and `ClosingStage`'s title chips; the extra-peer done row shows the sheet's current name for the id (just the peer if an orphan's text matches no tile); `ClaimChoiceModal` reads `kind`. e2e selectors updated (`prologue_screens`, `prologue_claim`, `disclosure_rows`).
- **Removed.** `handler/prologue_tile_rename_integration_test.go` (073's tests): they ran 073's SQL against `choice_name`, which no longer exists; the 074 tests now cover those names, including the orphans.

## How it was verified

Against this branch's code, on private databases (`uneasy_claude_prologue_tile_ids_*`):

- `make check-fast`: passes. `make lint-migrations` (squawk): clean. `make test-integration`: whole suite passes.
- 074 tests (`handler/prologue_tile_ids_integration_test.go`): all 36 tiles plus extra peers map to their IDs, down puts the names back, up again re-converts; an old name beside a live row keeps its text; a lone old name maps; two old names for one tile, the earlier wins; an unknown name keeps its text; nothing deleted; the renamed constraints exist and one claim per tile is still enforced; down skips an ID whose name a row already holds as text.
- Handler tests: claim by `tile_id` (stores the ID; reply has no `choice_name`); taken tile → 409; unknown ID, another sheet's ID, or `choice_name` only → 400 with their messages; law/rumor by `Kind`; extra peer by `tile_id` (400 on `title_name` only, 409 when taken, also when taken in the choosing phase), with `ranking-state` carrying `tile_id` and no `title_name`; `TestClaim_SurvivesRenamingTheTile` stores a claim, renames the tile and changes its cards in the live sheet, and reads the claim list back against the same tile.
- Each guard run once with its fix removed, and failed: pass 1 skipping a tile, the pass-2 `NOT EXISTS`, the `DISTINCT ON`, the constraint rename, the down guard, either `tile_id is required` check, the claim stored under the name, a blank and a duplicate ID, law-by-name, and the client's claim key (Vitest).
- Before/after on one database: a game seeded on a build of `main` (claims made by name), then this branch's server started on the same database; migration 074 turned the three names into `monarch`, `spymaster`, `seaside`. The Titles grid at 375px as the claimer is byte-identical before and after.
- e2e against this worktree's own server (9/9: `prologue_claim`, `prologue_screens`, `disclosure_rows`, `start_prologue`), plus a throwaway spec (deleted) that drove the closing stage's title chips and "Create peer" and read the row back (`tile_id` stored).
- The deploy window, run for real: a build of `main` serving a database, migration 074 applied under it, then an old-tab claim by name: **500 "could not check claim status"**, no row written, and the old sheets read fails with `column "choice_name" does not exist`. Loud, nothing written wrong. A binary built from `main` started on a 074 database exits at start with `no migration found for version 74` (`db/migrate.go`), so a code-only rollback crash-loops.

Not run: a Railway deploy.

## Behaviour changes to look at before merging

Nothing visible. Merge danger (also in the PR):

- **The migration** runs at server start and a revert does not undo it.
- **Deploy window.** While the old server still serves, its Prologue requests (claim, sheets, extra peer) fail with a 500 because its queries name a column that no longer exists. Nothing is written; the player taps again once the new server is up.
- **Old tabs** (still on the old client) are refused (400 "tile_id is required") until they reload.
- **Rollback** means running the 074 down migration first, then the old build; deploying the old build alone crash-loops.

## Open questions for the owner

None.

## Noticed, not fixed

- `deadcode` lists `handler/push_notifications.go: reminderBodyFor` as unreachable; on `main` already, does not fail `make check-fast`.
- The private DECISIONS file should get a line: Prologue tile identity is the fixed ID, never the name or card pair (not edited from here).
