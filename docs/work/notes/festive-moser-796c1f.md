# Prologue points: no cost per asset, 5 for being taken from

Branch `claude/festive-moser-796c1f`. Builds the owner's 2026-12-11 ruling (private RULINGS, Prologue,
"Points replace the ANY bidding"): nothing costs a player for holding an asset; a slot with no asset scores
16 (its card moved this round) or 8 (the claimer holds it); each time an asset is taken from a player, that
player scores 5 on every track.

## What changed and why

- **The rule** (`game/prologue_points.go`, `frontend/src/lib/prologue/points.ts`): `AssetCost` and
  `ASSET_COST` are gone, `TakenFromPoints`/`TAKEN_FROM_POINTS` = 5 added, and the totals add 5 for every
  take to the player it was taken from. The slot values are 16 and 8
  (`game/prologue_slots.go`, `points.ts`). The two-player round-3 take still scores 0 for its taker; the
  player it was taken from still scores 5.
- **How the take is known: recorded, not derived.** A new table `prologue_takes` (migration 078) gets one
  row per take, written in the claim that makes it (`applyClaimSlot`). Why not
  `3 × claims − no-asset slots − non-MC assets held`: that identity holds only while the claims are the
  only thing creating or removing assets. It breaks if a player's main character is moved onto a card
  asset, if an asset is destroyed or renamed into a different type, for a game the start-up settle ranks
  from an older turn-based Prologue (its claims make a different number of assets), and for any dev route.
  A recorded take is exact and needs no such argument. A row names the player taken from and the taker,
  never the card or the track, so sending it to every client reveals nothing a sealed peer hides.
- **Takes made before the deploy.** `player_cards` keeps only a card's latest move, so a chain (A takes from
  B, C takes it from A) cannot be rebuilt from it. The log can: every take posts an `asset.taken` line whose
  `system_data` holds `old_owner_id` and `new_owner_id`, and a Prologue take has no row number. Migration 078
  fills `prologue_takes` from those lines, once, for the games still in the Prologue, so each rescores for the
  takes it already had and a chain keeps every link. It is a one-off in the migration, not a start-up hook: a
  hook that read the log on every start would score any later code that posts a Prologue `asset.taken` without
  writing a row (as `DevTakeAsset` does) at the next restart, and the live board would disagree until then.
- **The stored slot values.** Migration 078 converts every stored 11 and 3 to 16 and 8 and narrows
  `prologue_slot_anys_points_check` to `(8, 16)`, so every game already in the Prologue scores under the new
  rule. The owner ruled (2026-12-11) that the old and new servers overlapping during the deploy is unlikely
  enough not to design for, so there is no widened CHECK and no mapping on read. A server that still wrote 3
  or 11 would be refused by the CHECK.
- **The client** reads `takes` from `GET /prologue/cards` and from each claim's WS payload and reply
  (`claimApply.ts`: `applyTakes`; `isApplicableClaim` now also needs `takes`, so a payload from a server
  that predates it makes the client reload, which reads them). `pointsFactsOf` takes them.
- **The help** (`PrologueHelp.svelte`) loses "Every asset you hold costs 5 on every track" and says
  "A linked asset taken from you takes its score with it, but you score 5 on every track for it."

## How it was verified

- `make check-fast`: passes (Go lint and unit, svelte-check, Vitest 4436 tests, squawk on migration 078).
- `make test-integration` on a private database: passes (all nine packages).
- Shared case files: `game/testdata/prologue_points_cases.json` gained a `takes` field on every case and
  new cases, and both the Go and the Vitest suites read them. Added: a take chain B → A → C (B and A each
  score 5, C scores the card's face), the two-player round-3 take with the loser's 5, slots at 16 and 8, and a
  `round_end` case (three players, two rounds) whose test rebuilds the old rule from the same facts and
  checks that every number is the old one plus 15 per claim, the same for everyone, so the standings are
  unchanged. Both suites run that check.
- Integration tests: a chain through the real claim route (rows written, the reply and the page's read carry
  them with no card or track, the points count each), migration 078's backfill (a chain of two takes in the log gives both losers a row; a Main Event take, a take in a game past the Prologue and a take by another game's player give none) and its conversion (the schema
  taken back to before it in a transaction, rows stored as 11 and 3 and with no score, then converted to
  16 and 8 and the CHECK refusing 3, 11 and 5).
- Every new test fails without its fix (`make bite`, 20 swaps across Go, Vitest, the integration tests and the
  migration's backfill and conversion).
- e2e: all Prologue specs (`prologue_*`, `start_prologue`, 25 tests) pass against a server built from this branch
  on a private database. They caught one `+3` I had missed in `prologue_slots.spec.ts`.
- The log's real shape: an earlier rehearsal, when the backfill still ran at start-up, started a game made and
  taken in by the previous build (schema 077) under this branch's server, and it read back all 8 takes of its
  three games from the `asset.taken` lines. The migration's SQL is the same read, now covered by its own test
  with rows posted through `CreateSystemPost`. The move into the migration was not rehearsed again on a live
  previous-build game.
- 375px before/after shots: in the PR body.
- Not run against my code: the full e2e suite (only the Prologue specs), the production database, and a rolling
  deploy, which the owner ruled not worth designing for.

## Behaviour changes to look at before merging

- Every number on the live board is up by 5 per asset the player holds, against what it showed before the
  deploy, and is no longer lowered by gaining. A game partway through its rounds changes by the same amounts
  for every player who has claimed the same number of times; mid-round numbers differ on purpose.
- `DevTakeAsset` (`/api/dev/*`) posts a Prologue `asset.taken` without a `prologue_takes` row, so a dev take in
  a Prologue game scores nothing for the player it was taken from. Dev only; it was already the case that it
  skips the claim.

## Open questions for the owner

- None. The owner approved the help's new scoring line as drafted (2026-12-11).

## Noticed, not fixed

- `docs/work/questions/prologue-two-slot-no-asset-line.md` quoted the chat line with 11, 3 and a sum of 14, which
  this change made false. Only those numbers were updated, to 16, 8 and 24; no wording was touched.
- `docs/work/next/prologue-seal-serving-marginalia.md` and the private DECISIONS entries still describe the
  cost in places the owner's 2026-12-11 note already marks as replaced; nothing here needed them.
