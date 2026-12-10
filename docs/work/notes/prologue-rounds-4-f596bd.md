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
ranked by how many ranks a player has on it (their cards of its suit plus ANY placed there).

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
"beats" can loop). Rung 0 is the rank count (the cards of the track's suit held plus the ANY
declared on it, hearts and no-asset ANY alike); then (1) more ANY lose; (2) more takes
lose; (3) more tile assets of the track's type win (holdings for Power, resources for Knowledge,
artifacts for Esteem; assets a claimed tile gave, not the assets a card made, which keep their card link until the last track resolves so the two can be told apart); (4) fewer total assets win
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

**ANY counts with the hearts.** A no-asset ANY (`prologue_slot_anys`) counts wherever a heart does:
placing on a track, the bright/grey greedy, the refund of wasted ranks, the auto-done rule, the
declare steps' wait state and the standing strip. They are declared exactly like hearts (migration
076 adds `prologue_slot_anys.committed_track`). The open part is in
`docs/work/questions/prologue-no-asset-ranks-declared-like-hearts.md`.

**Your standing** shows how many ANY you have in its row title ("ANY ×3", counting only unspent ANY and hidden at 0), and the
open row has one sentence on what they do. A heart is drawn with its Peer icon and a no-asset one
with `NoAssetGlyph` (the short dash). The copy never says "wild".

**Where ranking happens.** Each track is ranked by `resolveTrack`, which runs inside the declare step
that closes it: when the last player who can act marks Done (`SetPrologueDone`), or when a track is
entered with nobody able to place ANY (`autoResolveIfNobodyCanDeclare`, run by the last claim for
Power and by each resolve for the next track). The last claim therefore ranks Power, Knowledge and
Esteem straight through only when no player holds ANY to place; otherwise the declare steps
stay, now as one simultaneous step per track with no ordering after it. `SettleParkedRankings` at start-up
only resolves a track nobody can act on (a game parked across a deploy that changed what counts as a
decision); it does not rank a game that still has a decision in it.

**Two at once.** Every place that ranks or moves the step takes `LockGameForTurnEnd` (FOR NO KEY
UPDATE) first, re-reads the step under it, and holds broadcasts until commit (`inTx`): the last
claim, `SetPrologueDone`, `CommitTrackHearts` and the start-up settle. Two Dones landing together
resolve the track once (both return 200: the first records its flag, the second sees both and
resolves; a Done that arrives after the resolve finds the step moved and is refused with 409), a heart committed
as the track resolves is either counted or refused, never placed on a track that has already been
ranked. Two last-seeming claims both return 200: the second finds the game already ranked and
changes nothing. Tests: `handler/prologue_declare_race_integration_test.go` (each bites; removing
the lock from either handler fails it) and the start-gate test in
`handler/prologue_ranking_integration_test.go`.

**The choosing-over signal still works.** Non-NULL `prologue_ranking_step` still means the choosing
is over: ranking starts inside the last claim (and runs on to `closing` there only when nobody can
spend ANY; otherwise the declare steps follow) and the field stays set, so
`prologueChoosingOpen`, the client's `choosingRound`, `game/prologue_placeable.go`,
`handler/phases.go`, `handler/wait_state.go`, `handler/accounts.go` and `tableTitle.ts` read it
unchanged. A test pins that piece 3's marginalia cap lifts once rounds end.

**Monarch succession (ADR-007)** is title-based and reads no ranking while a throne is
established, so the monarch is unchanged. With no throne, the fallback (`pdHighestPowerMember`)
reads the persisted Power rankings, which now contain every real player (the players with nothing
on a track are written, tied and ladder-ordered, where before they waited for the top player). Two
integration tests in `handler/prologue_ranking_integration_test.go` pin both reads on a game ranked
automatically.

**Declare steps wait only for players who can place.** `prologueDeclareWaitees` now names a player
only when they hold ANY they could still place on the track (`PlaceableAnyCount`) and have
not marked Done, as the client does. Before, it named everyone not Done, so a player with nothing
to place showed as owing a tap with no button, and was pinged for it.

**Wording** (owner, 2026-12-10: there is no noun; the styled code is what a player holds and spends). One pass over the Prologue, including lines pieces 2 and 3 wrote. POW, KNO, EST and ANY are the styled code (`.track-code`) in prose, and take no "an" and no plural "s" ("ANY ×3"). "Rank" means only a position on a track. The step heading reads "Spend ANY on Power" and the hand "Tap one to spend it on Power. Spend as many as you're willing to; any you don't end up needing come back to you." Your standing reads "Your standing · ANY ×3", counts only unspent ANY and is hidden at zero. The helps say what you've gathered by its codes, and the claim's ANY line says "You gain ANY instead, with no asset". The chat line reads "alice gained ANY, with no asset" / "alice gained ANY ×2, with no assets"; the chat draws a system line as plain text, so the code is not styled there (styling it would need new markup in the feed, which I did not build). A unit test renders the Prologue's copy and its aria labels and fails on "an ANY", "ANYs", "ANY's", "ANY rank" and "ANY card". The step heading itself is a plain string drawn by the page, so it is not styled either.

## How it was verified

Against this branch's code, on a private server (port 8147) and the private database
`uneasy_claude_prologue_rounds_4_f596bd`:

- `make check-fast` (lint, vet, unit, knip, svelte-check): clean (re-run after the last e2e edit).
- `make test-integration` on the private database: the whole suite passes, including the new
  `handler/prologue_ranking_integration_test.go`: two last-seeming claims at once rank exactly once
  (a start gate holds the second until the first holds the lock), the old route answers 410, the
  claim's broadcasts arrive only after commit, a parked game with nobody able to place settles, the
  cap lifts after the rounds end, and succession reads the right rank 1 and the ranked fallback), plus
  the declare race tests, the waitee test, and a real-router test (`cmd/server`) that the removed route
  answers 410.
- **Bite checks.** Removing the lock from the claim made the once-only test fail, as it should. My
  first attempt at that check did not change the file (a BSD `sed -i` pattern that matched nothing),
  so the test passed; I redid the edit with a script, saw the failure, and restored the file. The
  ladder was checked the same way in Go and in TypeScript: flipping rung 4's direction or swapping
  two rungs fails the shared case table on both sides.
- e2e on the private server: `prologue_screens`, `prologue_copy`, `prologue_claim`,
  `prologue_slots`, `start_prologue`, `disclosure_rows`, `watcher_ping_row`, `rankings_sheet`,
  `main_event_seed`, `public_record`, `tone_coalescing`, `news_read_main_event`, `join_link`,
  `lobby_invite`: all pass. Two `prologue_copy` declare tests needed their premise updated (a
  "player with no ANY" now means no heart and no no-asset ANY), so they pick tiles that leave
  one player with nothing to place; the old ordering e2e test was removed with its screen.
- 375px screenshots, before (piece 3's branch built on its own server and database) and after, each
  opened and read: the selected tile's detail rows, the hand strip and track board, Your standing
  closed and open for a player with a heart and a no-asset ANY, the Knowledge declare step after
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
- **Hearts' values no longer matter**, only that a heart is ANY. A heart is worth the same
  as any other ANY.
- **Spend order.** When a player places more ranks than a track needs, the greedy greys the
  no-asset ANY first, then hearts by id, so the spare no-asset ANY goes back to their hand and a
  heart is the one spent. Both are worth the same on the track; it only changes which kind is left in
  hand. The other order is in the question file.
- **Merge danger, games mid-flight.** A deploy while a game sits at a declare step: the asset-card
  links are cleared only at the closing entry now, but a game already past the old clear has its
  card assets reading as tile assets, which only affects rung 3 ties. Takes made before the deploy
  count as makes on rung 2, since the old code recorded no distinction. Ranking now runs inside the
  last claim's or last Done's transaction, so a ranking error rolls that action back and every retry
  fails the same way until it is fixed.
- **Old tabs.** A tab open across the deploy that posts to the removed route gets a 410 message; a
  stale claim body (the old `committed` shape) gets a 409. Both read as "reload".

## Open questions for the owner

- `docs/work/questions/prologue-tie-ladder-readings.md`: four readings inside the settled ladder.
- `docs/work/questions/prologue-no-asset-ranks-declared-like-hearts.md`: spend order and whether the
  hand shows the two kinds apart.

## Noticed, not fixed

- The e2e helper `frontend/tests/e2e/prologue_copy.spec.ts` picks tiles by name; any change to the
  sheets' card pairs will silently change who holds ANY. A helper that reads the holdings
  would be sturdier, but is out of this piece.
- `docs/STYLE_GUIDE.md` and `frontend/src/lib/README.md` were edited only for what this piece
  removed or added (WeightMeter, SetAsidePlacer, ordering.ts, the standing strip's ANY count).
