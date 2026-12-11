# Prologue points 3: points rank the tracks

Branch `claude/prologue-points-ranking-73fc83`, a draft PR into `claude/prologue-rounds` (#414), cut from
the #426 merge (`c85f31f4`).

## What changed and why

The owner replaced the ANY bidding with points: one number per player per track, highest first. Points
now decide the Prologue's three rankings, and everything that served the old bidding is gone.

- **The ranking.** `game/prologue_points.go` has the totals (`TrackPoints`) and the order (`RankTracks`):
  a card asset by face on its suit's track, a peer by face on the track its holder picked (counted
  from the end of the round it was gained in), a no-asset slot's recorded 11 or 3 on every track, a
  tile's own asset +7, each asset held -5, round-3 lateness `floor(10 * before / (players - 1))`, a
  round-3 take at two players scoring 0 for its taker, and level players parted by whose last claim
  came first (then player id). The last claim of round 3 ranks all three tracks inside its own
  transaction (`rankPrologue` in `handler/prologue_ranking.go`) and the game goes straight to the closing.
- **Removed:** the declare and spend steps, the tie ladder, the heart refund, committed hearts and
  track-done (queries, routes `committed-hearts`, `done`, `ranking-state`, events, wait kind), and on the
  client `HandStrip`, `spendAny`, `refund`, `commitSync`, the declare mode of `PrologueView`, "Unplaced ANY", the ANY count in
  Your standing, the "Power ranking" titles, `topRanks` in `tableHeader.ts`, and deep gold meaning "top rank".
- **Scores are kept** in `prologue_scores` (in migration 076): the Main Event changes the assets the totals
  were counted from, so the Prologue's final word is stored, not rebuilt. `GET .../prologue/closing-state`
  (replacing `ranking-state`) serves the scores with the extra peers and the ready count.
- **The board** (`TrackBoard.svelte`) draws each player's number from 100 on every track (display only),
  the viewer's own in deep gold. A peer gained this round is sealed: its holder sees a grey lock and
  "+N" on the box of the track they picked (summed for two hearts); everyone else gets one line under the
  board. Level players get one line saying who finished claiming first (closing board only, see below).
  `StandingStrip` lost its ANY count and wears a blue dot after a round that gained a peer ends, until opened.
- **Revealed tracks:** `PrologueView` refetches `/prologue/cards` when the round number changes, so
  every player has the tracks the round-end line just made public, without a reload.
- **The help** keeps two scoring lines, says "Make, take or no asset", and explains no number.
- **Mirror:** TS totals are in `lib/prologue/points.ts`; Go and TS read the same
  `game/testdata/prologue_points_cases.json` (21 cases, 2 to 5 players) strictly (unknown keys fail, an
  empty table fails). The one-slot rule is Go-side in the test file only: the server records a no-asset
  slot with `SlotAnyPoints` and never needs the whole `slotPoints`, and deadcode refused an unused exported one.
- **Migrations:** 076 is trimmed in place (`moved_by_take`, `moved_choice_id` (kept: the client's `keepTrack`
  in `claimApply.ts` reads it) and the new `prologue_scores` table). 075 and 077 are untouched; there is no 078.
  `prologue_committed_hearts` and `prologue_track_done` stay for now: next item
  `prologue-drop-committed-hearts-tables`.
- **Seeds:** `prologue_ranking` became `prologue_last_claim` (round 3, one claim left); `seedPrologueLastClaim`
  in the e2e helpers; `docs/DEVELOPMENT.md` updated.

## How it was verified

Against this branch's code:

- `make check-fast`: passes.
- `make test-integration` on a private database: passes, including #426's sealed-track test and the new
  `TestRanking_*` (40 racing last claims rank once; a whole Prologue scored by hand at two players; the
  parked-game hook).
- Prologue e2e specs against this branch's own server (`prologue_seeds`, `prologue_screens`,
  `prologue_copy`, `prologue_points`, `prologue_peer_track`, `prologue_claim`, `prologue_slots`,
  `start_prologue`), plus `rankings_sheet`, `disclosure_rows`, `public_record`, `watcher_ping_row` and the
  other specs that open a Prologue or the Rankings sheet: all passed.
- Each new test bites (`make bite`): lateness rounding and the peer-sealing rule (Go cases and TS cases),
  the asset cost and the in-transaction ranking (integration), the viewer-following sealed mark, the
  tie line (live only between claimed players), and the refetch on round change (source guard).
- 375px screenshots, before (base `c85f31f4` server) and after, each opened and read; see the PR.

**Did not run:** the full `make test-e2e` suite (only the specs above), anything at two-column desktop
widths, and a real deploy over a parked game (the hook is tested against games parked by hand).

## Behaviour changes to look at before merging

- **A game parked at a declare or set-aside step at deploy** is ranked by points by `SettleParkedRankings` at
  server start and lands at the closing; its old placements and committed hearts are ignored. A heart with
  no track scores nothing on any track and still costs 5; there is no pick prompt (production had no game
  mid-choosing). A game that enters a declare step via the OLD server after the hook ran needs a restart to settle.
- **A game parked by `main`'s server** (at a declare or set-aside step) has its asset links cleared, no
  `prologue_slot_anys` rows (so none of the 11 or 3 for a no-asset slot) and no `peer_track` (so its hearts
  score nothing), and its lateness follows the order its claims were made in under `main`. The settle reads a
  tile's own assets from the claims, not the links, so it doesn't double-count; what the game lost is lost.
  At the owner's check on 2026-12-11 production had no game at a declare or set-aside step, so this is a safety net; re-check just before #414 merges, together with the mid-choosing check.
- **A take served by the old server during the deploy** keeps the previous holder's `peer_track`. The new
  code takes a peer's track as it finds it, whoever holds it, so that peer scores on the previous holder's
  track for the new holder (once its round ends). A NULL track scores nothing and costs 5.
- **Private databases that ran the old 076 (or the 078 that held `prologue_scores`) must be recreated:** the
  server won't run 076 again.
- **Old tabs:** an old tab's `reload()` includes the removed `ranking-state` read, so its 404 rejects all three
  reads and the choosing screen errors until the tab is reloaded.
- **The old server can undo a settle during the deploy window:** its `SetPrologueDone` → `resolveTrack` reads
  the step without a row lock and can write over `closing`, pushing a settled game back to a declare step, which
  `SettleParkedRankings` ranks again only at the next start. The window is the deploy itself (old and new
  servers both up); there is no re-settle on a read.
- **The claimant sees their own sealed mark even in the copy they watch.** After a claim the claimant is
  shown a copy of the first player still owed, drawn as that player, so a mark keyed to the drawn-as
  player could never appear. It follows the real viewer (`viewerID`): it is their own hidden information, so
  nobody else's screen gains anything.
- **The tie line is on the live board too,** between players who have claimed (everyone is level at 100
  before a claim); the live order separates level players by whose last claim so far came first. At three or
  more it reads "they rank in the order they finished claiming."
- **The Rankings sheet and the end screen draw no numbers or tie line** (their ranks move after the Prologue).
  The brief said they should read the same; question filed.
- **Removed routes:** no 410 stubs for `committed-hearts` and `done`; a stale
  tab gets a plain 404 (`place-set-asides` keeps its 410).

## Open questions for the owner

- `docs/work/questions/prologue-two-player-round-3-take-asks-for-a-track.md`
- `docs/work/questions/prologue-rankings-sheet-shows-no-points.md`

## Noticed, not fixed

- `PrologueStep*` constants for the declare steps are gone, but the stored values live on in the hook's SQL
  (`declare_%`, `place_set_asides_%`) until the hook is retired after the deploy.
- The throwaway evidence driver is not committed.
