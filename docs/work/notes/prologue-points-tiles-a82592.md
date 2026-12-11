# Prologue points 2: the numbers in an opened tile, and each category's +7 (branch claude/prologue-points-tiles-a82592)

## What changed and why

The points design replaces the ANY bidding (RULINGS, "Points replace the ANY bidding"; DECISIONS,
"Points replace ANY: the screens"). This piece is the client's share of how the tiles read.

- `frontend/src/lib/prologue/points.ts` (new, pure):
  - `slotPoints({suit, value, outcome, held, viewerID, round, players})`: a card asset makes or
    takes for its face (A 99, K 98, Q 97, J 96); a peer for its face (A 95 … J 92); a slot with no
    asset scores 11 when its card moved this round or 3 when the viewer already holds it; a take in
    round 3 at two players scores 0. Throws on a face the deck does not have.
  - `slotTrackWord(suit, outcome)`: POWER / KNOWLEDGE / ESTEEM, ANY TRACK for a peer, ALL TRACKS for a
    no-asset slot.
  - `sheetOwnSuit` / `sheetOwnCode`: a category's own asset is the one track its codes leave out, so
    the +7 goes to EST on Titles, POW on Hailing From and KNO on Laws & Rumors (checked on screen).
  - `OWN_ASSET_POINTS = 7`.
- `game/testdata/prologue_slot_points_cases.json` (new): 24 flat cases (card, outcome, the card's
  holder and moved round, viewer, round, players, expected number). Shared with the Go mirror that
  `prologue-points-ranking.md` adds.
- `frontend/src/lib/prologue/points.test.ts` (new): the cases through a vitest table, which fails if
  the file is empty; `slotTrackWord`; the own-track derivation.
- `frontend/src/lib/components/phases/PrologueView.svelte`:
  - each opened row's right-hand side is `+N` then the track word, where the track word stood, with
    the podium kept and the take's blue on the left as before;
  - the ↑ and its CSS are gone;
  - each category header shows its own `+7 CODE` beside the name, small and secondary. The name is
    `nowrap` so the three titles hold one line at 320px (a wrapped "Hailing From" pushed the codes
    and the caret onto a second row).
- `frontend/src/lib/components/prologuePoints.test.ts` (new): source guards: no arrow, the number and
  word are written per row, the own +7 is drawn from `sheetOwnCode`.
- `frontend/tests/e2e/prologue_slots.spec.ts`: the detail-row assertion near line 146 now expects
  `+3 ALL TRACKS` for the card alice already holds (it was "any track"). Nothing else in that spec or
  in `prologue_screens.spec.ts` changed.

`choosing.ts` and `TileSlot.svelte` are untouched (the peer-track item owns them); `SUIT_MEANINGS`
is read through `trackLabel` / `trackCode`.

## How it was verified

Against this worktree's own server (`make build`, `UNEASY_DEV=1 PORT=8192`, private database
`uneasy_claude_prologue_points_tiles_a82592`, dropped at the end):

- `make check-fast`: passes (lint, Go unit, svelte-check, Vitest, the tracker check). Deadcode
  reports two unreachable functions in `handler/prologue.go` (`autoResolveAfterRankingEntry`,
  `enterPrologueRanking`); those are advisory and not in this change.
- Prologue e2e against port 8192, all 22 tests in `prologue_claim`, `prologue_copy`,
  `prologue_screens`, `prologue_seeds`, `prologue_slots` and `start_prologue`: pass, both before the
  last markup tidy and after it.
- `make bite`, each on the unbroken file first (must pass) and then broken (must fail):
  a face value (99 → 98); the held-vs-moved precedence; the two-player round-3 zero; the empty-table
  guard (cases replaced by `[]`); an arrow written back into the view.
- Integration: `make test-integration` on the private database passes (all packages).
- Screens, 375px, before and after, from a seeded round 2 (Bob's screen): the Titles tile
  "The Consort" (a take at +97 KNOWLEDGE and a no-asset row at +3 ALL TRACKS), the peer rows (+92 and
  +95 ANY TRACK), and the three category titles collapsed at 375 and at 320. Before: "any track" and
  the ↑; after: the numbers, and "Titles +7 EST" etc.
- Not run: `frontend/tests/shot.mjs` and `cmd/plandriver` (not needed for a client-only change of
  rows and headers); the Go side of the cases file (belongs to the ranking item).

## Behaviour changes to look at before merging

- Opened tiles show numbers. Grid tiles do not.
- A claimed tile's rows keep their track word and show **no number**. The number describes what a
  claim would add, and a claimed tile's claim is no longer on offer. (Judgment call; see below.)
- A no-asset slot where the viewer holds the card and it also moved this round shows **+3**, not 11.
  The ruling names both conditions and doesn't say which wins; the holding wins here, since the claim
  is a no-op for the holder. Pinned by a case in the cases file.
- "+N" uses `players.length` for the two-player rule. I did not check whether a dummy appears in
  that list; if one does, a two-player game with a dummy would not zero its round-3 takes. Worth a
  look in the ranking item, which counts players the same way.

## Open questions for the owner

1. Claimed tiles: no number in their rows (see above). Should a claimed row show what the card
   scored, which would need the claim's outcome stored, or stay numberless?
2. The viewer-holds versus moved-this-round precedence (3 vs 11) for a no-asset slot. The ruling
   names both and doesn't order them. The case is pinned as 3.

## Noticed, not fixed

- `frontend/src/lib/components/phases/prologue/StandingStrip.svelte:89` warns
  `state_referenced_locally` (`initialOpen`). Pre-existing; not in this change.
- The `.detail-points` class carries no style of its own; the number inherits the track word's
  type. Left plain on purpose, to match the signed-off look.
