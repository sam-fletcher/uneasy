# Prologue rounds, piece 4: automatic ranking, with card weights and the set-aside ordering gone

Branch `claude/prologue-rounds-4-f596bd`, stacked on piece 3 (`claude/prologue-rounds-3-9ae606`),
itself on pieces 2 and 1. Piece 4 of the four in `docs/work/next/prologue-simultaneous-rounds.md`
(edited: piece 4 marked done). Merges only with pieces 1 to 3, in order.

## What changed and why

**No card weights.** A card is a name, never a rank. `WeightMeter.svelte` is deleted and the
meters are gone from the selected tile's detail rows (the podium `LogMark family="ranking"` stays
on each row's ranking side), the hand strip, the track board and the help. Readers of the old
`cardRank`/`cardWeight`, all changed or removed:
server `game/prologue_refund.go` and `game/prologue_rankings.go`; client `prologue/refund.ts`,
`prologue/choosing.ts` (`cardWeight`), `HandStrip.svelte`, `TrackBoard.svelte`,
`PrologueView.svelte`, and the tests `choosing.test.ts` and `refund.test.ts`. A track is now
ranked by how many ranks a player has on it (their cards of its suit plus ANY ranks placed there).

**Ranking is automatic.** Book step 6 (the top player orders the players with nothing on a track)
is gone. Those players are tied at zero and the ladder places them. Deleted: `SetAsidePlacer.svelte`,
`prologue/ordering.ts` (+ test), the `set_aside` state and the `prologue.set_asides_placed` event,
and the integration suite `handler/prologue_set_asides_integration_test.go`. The route
`POST .../prologue/place-set-asides` stays as a stub that answers 410 with a message (an old tab
that posts there gets a clear error, never a 500).

**The tie ladder** is one function, `game/prologue_ranking_ladder.go` (`tieLadder`), as the owner
settled it on 2026-12-10 (it replaced the first draft's three rungs, which I had built from the
brief). Each rung is one count per player on one track, taken when the rounds end, and players
are sorted by the counts rung by rung, never head to head (with three or more tied, a head-to-head
"beats" can loop). Rung 0 is the rank count (the cards of the track's suit held plus the ANY ranks
declared on it, hearts and no-asset ranks alike); then (1) more ANY ranks lose; (2) more takes
lose; (3) more tile assets of the track's type win (holdings for Power, resources for Knowledge,
artifacts for Esteem; assets a claimed tile gave, not card assets); (4) fewer total assets win
(every live asset but the main character); (5) whoever finished first wins: the latest claim
behind a rank the player still counts on the track, earlier round then earlier time, or their
last claim of all for a player on zero. It is mirrored in `prologue/refund.ts`. A table test in
each language reads one shared JSON file, `game/testdata/ranking_ladder_cases.json`, which has a
case per rung (tied on every rung above, differing only on its own), a "loser is better on every
rung below" case per rung, three players tied at zero, and a three-player case where each beats
the next on a different rung. Nothing in the main UI names a rung; PrologueHelp says only that
ties are broken automatically. The readings the build chose are in
`docs/work/questions/prologue-tie-ladder-readings.md`. The inputs are loaded in
`handler/prologue_ranking.go` (`loadRankingInputs`, `loadRankingAssets`); the client reads the
assets it already holds (`assets` is now a prop of `StandingStrip` and `TrackBoard`).

**ANYs join the hearts.** A no-asset rank (`prologue_slot_anys`) counts wherever a heart does:
placing on a track, the bright/grey greedy, the refund of wasted ranks, the auto-done rule, the
declare steps' wait state and the standing strip. They are declared exactly like hearts (migration
076 adds `prologue_slot_anys.committed_track`). The open part is in
`docs/work/questions/prologue-no-asset-ranks-declared-like-hearts.md`.

**Your standing** shows how many ANY ranks you have in its row title ("3 ANY ranks"), and the open
row has one sentence on what they do. A heart is drawn with its Peer icon and a no-asset rank with
`NoAssetGlyph` (the short dash). The copy never says "wild".

**Two at once.** The last claim computes every track's ranking inside the transaction it already
holds under `LockGameForTurnEnd` (FOR NO KEY UPDATE), with broadcasts held until commit (`inTx`).
Claims queue on that lock, so only one of two last-seeming claims sees the game complete and ranks
it; the other finds ranking already done and is refused as stale. Nothing ranks outside the lock.

**The choosing-over signal still works.** Non-NULL `prologue_ranking_step` still means the choosing
is over: ranking now runs to `closing` inside the last claim and the field stays set, so
`prologueChoosingOpen`, the client's `choosingRound`, `game/prologue_placeable.go`,
`handler/phases.go`, `handler/wait_state.go`, `handler/accounts.go` and `tableTitle.ts` read it
unchanged. A test pins that piece 3's marginalia cap lifts once rounds end.

**Monarch succession (ADR-007)** is title-based and reads no ranking, so it still sees the right
rank 1. The power-rank fallback reads the persisted rankings, which now contain every real player
(the players with nothing on a track are written, tied and ladder-ordered, where before they waited
for the top player).

## How it was verified

Against this branch's code, on a private server (port 8147) and the private database
`uneasy_claude_prologue_rounds_4_f596bd`:

- `make check-fast` (lint, vet, unit, knip, svelte-check): clean (re-run after the last e2e edit).
- `make test-integration` on the private database: the whole suite passes, including the new
  `handler/prologue_ranking_integration_test.go`: two last-seeming claims at once rank exactly once
  (a start gate holds the second until the first holds the lock), the old route answers 410, the
  claim's broadcasts arrive only after commit, parked games settle (below), the cap lifts after the
  rounds end, and succession reads the right rank 1.
- **Bite checks.** Removing the lock from the claim made the once-only test fail, as it should. My
  first attempt at that check did not change the file (a BSD `sed -i` pattern that matched nothing),
  so the test passed; I redid the edit with a script, saw the failure, and restored the file. The
  ladder was checked the same way in Go and in TypeScript: flipping rung 4's direction or swapping
  two rungs fails the shared case table on both sides.
- e2e on the private server: `prologue_screens`, `prologue_copy`, `prologue_claim`,
  `prologue_slots`, `start_prologue`, `disclosure_rows`, `watcher_ping_row`, `rankings_sheet`,
  `main_event_seed`, `public_record`, `tone_coalescing`, `news_read_main_event`, `join_link`,
  `lobby_invite`: all pass. Two `prologue_copy` declare tests needed their premise updated (a
  "player with no ANY card" now means no heart and no no-asset rank), so they pick tiles that leave
  one player with nothing to place; the old ordering e2e test was removed with its screen.
- 375px screenshots, before (piece 3's branch built on its own server and database) and after, each
  opened and read: the selected tile's detail rows, the hand strip and track board, Your standing
  closed and open for a player with a heart and a no-asset rank, the Knowledge declare step after
  Power resolved (where the top player used to get `SetAsidePlacer`), the closing board with a tie
  the ladder decided (bob and carol level on Knowledge: before, weight put bob first; now the
  ladder puts carol first; the board is unchanged after the settled ladder), and PrologueHelp's changed section.

**Did not run:** the full e2e suite (only the specs above); a real five-player table; any
production data (the owner says no production game is in or near the ranking step); the
parked-game move on a database with a game parked at `place_set_asides_X` outside the integration
test's own seed; a cross-browser check (Chromium only).

## Behaviour changes to look at before merging

- **Rankings change.** With no weights, results can differ from piece 3 wherever weights decided
  a tie. The screenshots above show one (Knowledge: carol above bob).
- **The top player no longer orders anyone.** The players with nothing on a track are placed by the
  ladder, with no screen. The step after a track's "Done" goes straight to the next track.
- **Hearts' values no longer matter**, only that a heart is an ANY rank. A heart is worth the same
  as any other ANY rank.
- **Spend order.** A no-asset rank is spent before a heart in the greedy. Prologue-only grey order
  (which of two equal wasted ranks is refunded) is arbitrary but stable.
- **Old tabs.** A tab open across the deploy that posts to the removed route gets a 410 message; a
  stale claim body (the old `committed` shape) gets a 409. Both read as "reload".

## Open questions for the owner

- `docs/work/questions/prologue-tie-ladder-readings.md`: three readings inside the settled ladder.
- `docs/work/questions/prologue-no-asset-ranks-declared-like-hearts.md`: spend order and whether the
  hand shows the two kinds apart.

## Noticed, not fixed

- The e2e helper `frontend/tests/e2e/prologue_copy.spec.ts` picks tiles by name; any change to the
  sheets' card pairs will silently change who holds an ANY rank. A helper that reads the holdings
  would be sturdier, but is out of this piece.
- `docs/STYLE_GUIDE.md` and `frontend/src/lib/README.md` were edited only for what this piece
  removed or added (WeightMeter, SetAsidePlacer, ordering.ts, the standing strip's ANY count).
