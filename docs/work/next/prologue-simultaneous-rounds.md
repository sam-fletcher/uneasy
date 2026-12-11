---
title: "Prologue in three simultaneous rounds, with no card weights and automatic ranking"
order: 100
---

Playtesters found the Prologue too slow. The slow part is the waiting:
claims go one player at a time, so a five-player table waits through 15
turns in a row. The owner designed a replacement on 2026-12-09. The full
design, with what was rejected and why, is the "Simultaneous Prologue
rounds" entry under Deferred designs in the private `DECISIONS.md`. Read
it before starting. It is a house rule and departs from the book in three
places: turn order, card weights, and the top player ordering the players
with nothing on a track.

## The design, in short

- **Three rounds.** Each player claims one tile per round, and everyone
  claims at once, first come, first served. A round ends when everyone has
  claimed. Tiles and their cards are unchanged.
- **Each card on a claimed tile does one of three things:**
  - **Make:** nobody holds the card, so the claimant makes its asset.
  - **Take:** another player holds it and it hasn't moved this round,
    so the claimant takes it. Takes come only from assets made in earlier
    rounds, and an asset changes hands at most once per round.
  - **ANY:** otherwise, meaning the card was made or moved this round, or
    the claimant already holds it. An ANY is a wild rank with no asset; it
    can't be taken and it loses ties.
- **The picker shows the outcome before the claim.** It shows each slot as
  make, take or ANY. The claim carries what the picker showed, and the
  server refuses it if that has changed: "This tile changed while you were
  choosing." The refused claim keeps any typed text.
- **Every take asks for a marginalia on the taken asset,** written by the
  taker. It goes in a required box with the question filled in for this
  pair ("Why does *In the Desert* let you take *Ironhold* from bob?") and
  no suggestions or reroll. Its chat line goes straight after the claim's
  "took" line.
- **Card assets keep room for takes.** On card assets, the marginalia a
  player adds themselves are capped at 2 through rounds 1 and 2, at 3 in
  round 3, and at 4 from Closing on. A take's own note always fits. The
  blocked "+" says why ("Room kept for the story of a take: opens in round
  3"). Tile assets and the main character have no cap.
- **No card weights.** A card is a name, never a rank.
- **Ranking is automatic.** The players with nothing on a track are just
  tied at zero, so the screen where the top player orders them goes. Each
  tie runs down a ladder whose exact order is still open:
  - makes beat takes;
  - ANY lose;
  - perhaps a count of the track's tile assets;
  - earliest claim (round, then time) last, which always decides.

  The ladder is not explained in the main UI.
- **Unchanged:** the extra-peer step in small games, the hearts step (ANY
  join the hearts), the Closing gates, and the watcher copy (it already
  shows the first player in "Waiting on").

## Where it lands

- Server: `handler/prologue.go` (claims and turn order),
  `handler/prologue_ranking.go`, `game/prologue_rankings.go`,
  `game/prologue_placeable.go`, `game/prologue_sheets.go`, and
  `db/queries/prologue.sql`.
- Claims made at the same time must queue on a game row lock. Use
  `FOR NO KEY UPDATE`, as `LockGameForTurnEnd` explains, not `FOR UPDATE`.
- **New state:** ~~the current round~~ (derived in piece 1, nothing stored), ~~when each
  asset last moved, and the ANY each player holds~~ (migration 075, piece 2). Today the app keeps no record of takes, so this
  is a migration (a one-way door). Decide what happens to a game that is in
  its Prologue when this deploys.
- Frontend: `frontend/src/lib/components/phases/PrologueView.svelte` and
  `prologue/`.
  - `TileSlot`: the ANY state.
  - The claim sheet: the take box.
  - `MarginaliaRow`: the cap.
  - `SetAsidePlacer`: goes.
  - `PrologueHelp`: the rounds.

This is too big for one PR. A suggested split:
1. ~~Rounds and simultaneous claims.~~ **Done** (branch `claude/prologue-rounds-1-b5282b`;
   see its note, `docs/work/notes/prologue-rounds-1-b5282b.md`). The open round is
   derived (1 + the fewest claims anyone has), so it needed no migration. What piece 2
   inherits: claims queue on `LockGameForTurnEnd`, inside which the make/take/ANY
   decision and its stale-claim check belong; the turn event, claim reply and sheets
   read carry `round`, `claimant_ids` and `claims_made`.
2. ~~Make, take or ANY, with the stale-claim guard.~~ **Done** (branch
   `claude/prologue-rounds-2-ac6c17`; see its note,
   `docs/work/notes/prologue-rounds-2-ac6c17.md`). Decided under the game lock, one
   slot at a time; a claim whose `expected_outcomes` differ is refused with the stale
   message and writes nothing. Migration 075 adds `player_cards.moved_round` (a make
   stamps its round too) and `prologue_slot_anys` (per player, with round, tile and
   card). **Boundary for piece 4:** the server records ANY and the picker, sheet and
   chat show them, but nothing counts them yet. "ANY join the hearts" (the hand and
   standing strips, the declare steps, tie-breaks and weights) is piece 4's.
   The take's marginalia box and the marginalia cap are piece 3's.
3. ~~The take note and the marginalia cap.~~ **Done** (branch `claude/prologue-rounds-3-9ae606`;
   see its note, `docs/work/notes/prologue-rounds-3-9ae606.md`). A take asks the taker for a note
   (`take_notes` on the claim, required, 400 without it; written on the taken asset after the
   transfer, its chat line straight after the "took" line), and a card asset's marginalia that
   players add themselves are capped at 2 in rounds 1 and 2, 3 in round 3, 4 once every claim is
   made (`game/prologue_marginalia_cap.go`, mirrored in `prologue/marginaliaCap.ts`). The add
   route takes the game lock for a card asset in the choosing. **What piece 4 inherits:** nothing
   of this piece's changes how ranking reads, but its screens (the claim sheet's take steps, the
   retinue) are the ones piece 4 removes `SetAsidePlacer` beside; ANY in the hearts remain open.
   **The choosing-over signal:** `prologueChoosingOpen` (`handler/assets_marginalia.go`) and the
   client's `prologueChoosingRound` (the table page, derived from `prologueRound`, which the title bar reads too) both decide the choosing is over by reading
   `prologue_ranking_step`. Piece 4 changes how ranking runs, so it must keep that signal working
   (set when the last claim enters ranking, as now) or switch both readers to whatever replaces it;
   if it goes quiet the cap and the blocked "+" never lift, or never apply.
4. ~~Automatic ranking, with weights and `SetAsidePlacer` removed.~~ **Done** (branch
   `claude/prologue-rounds-4-f596bd`; see its note, `docs/work/notes/prologue-rounds-4-f596bd.md`).
   No card weights (`WeightMeter`, `cardWeight`, `cardRank` gone); the top player's ordering step,
   `SetAsidePlacer` and the `set_aside` state gone; ties run the owner's ladder in
   `game/prologue_ranking_ladder.go`; no-asset ranks join the hearts and are counted in Your
   standing. The last claim ranks every track inside the claim's own transaction. Migration 076.
   The ladder's open readings and the declaring of no-asset ranks are in `docs/work/questions/`.

Before building, check each piece against the full entry in
`DECISIONS.md`.

## Open

- **Points replace the ANY bidding** (owner, 2026-12-10, the Prologue points design board). Piece
  4's tie ladder and declare steps, and piece 5's spending, go: each player has one number per
  track, and the drama sits in the three rounds. Three items build it:
  `prologue-points-peer-track.md` and `prologue-points-tiles.md` (in parallel), then
  `prologue-points-ranking.md`. The ladder's open readings went with the ladder.
