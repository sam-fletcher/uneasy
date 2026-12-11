---
title: "Prologue points 3: points rank the tracks, the declare and spend steps go, the board shows the numbers"
order: 103
after: next/prologue-points-peer-track.md
---

The core of the points design that replaces the ANY bidding (owner, 2026-12-10). Read the private
RULINGS › Prologue ("Points replace the ANY bidding" and the three rulings after it) and DECISIONS
"Simultaneous Prologue rounds" › "Points replace ANY: the screens" before starting; several older
entries there are marked superseded by it. **Starts after both `prologue-points-peer-track.md`
(the peer's track) and `prologue-points-tiles.md` (`points.ts`, and `PrologueView.svelte`, which
this item also edits).**

## The rule

Each player has one number per track, and the highest ranks first. On every track:

- each card asset held scores by face on its suit's track: Ace 99, King 98, Queen 97, Jack 96;
- each peer held scores by face (Ace 95 to Jack 92) on the track its holder picked;
- each slot claimed with no asset adds 11 (its card had moved this round) or 3 (the claimer held
  it already) to every track;
- each tile asset held adds 7 to its type's track (holdings Power, artifacts Esteem, resources
  Knowledge);
- each asset held costs 5 on every track: every asset but the main character, a taken one
  counting for its taker;
- in round 3, the claims made before yours cost 10 × that count ÷ (players − 1), rounded down:
  0 and 10 at two players, 0/5/10 at three, 0/3/6/10 at four, 0/2/5/7/10 at five;
- at two players, an asset taken in round 3 scores nothing for its taker (it still costs 5),
  and its holder still loses it;
- level players: whoever's last claim came first ranks higher.

A peer's points count from the end of the round it was gained in, when its track becomes public;
its 5 counts at once. Dummies keep their fixed ranks per player count, as now.

## What goes

The declare and spend steps and everything that serves them, server and client:

- server: `game/prologue_ranking_ladder.go` and `game/testdata/ranking_ladder_cases.json`,
  `game/prologue_refund.go`, `game/prologue_placeable.go` (and their tests),
  `handler/prologue_committed_hearts.go` with its `ranking-state` and `committed-hearts` routes
  in `handler/routes.go`, the declare-step half of `handler/prologue_ranking.go`, and their
  integration tests (`prologue_auto_done`, `prologue_declare_race`, `prologue_ranking`,
  `prologue_committed_hearts`);
- client: `HandStrip.svelte`, `prologue/spendAny.ts`, `prologue/refund.ts`, `prologue/commitSync.ts`
  (and tests), the declare-step modes of `PrologueView.svelte`, the two routes in
  `frontend/src/lib/api/prologue.ts`, "Unplaced ANY", the Stepper there, the ANY count and its
  sentence in `StandingStrip.svelte`, and the "Prologue · Power ranking" titles (`tableTitle.ts`,
  `handler/wait_state.go`).

No token or count of ANY survives. The last claim of round 3 ranks every track inside the claim's
own transaction (as piece 4 does now) and the game goes straight to the closing. Keep the
choosing-over signal working (`prologueChoosingOpen` in `handler/assets_marginalia.go` and the
client's `prologueChoosingRound` both read `prologue_ranking_step`), and clear the card links where
the last track's resolution clears them today. Columns only the ladder read
(`player_cards.moved_by_take`, `moved_choice_id`, `prologue_slot_anys.committed_track`,
`prologue_committed_hearts`) can be dropped in a later migration; say which in the note.
Decide what a game parked at a declare step does when this deploys (`SettleParkedRankings` is the
startup hook piece 4 used) and put it in the PR's merge-danger section.

## The board

- **The ladder as built, with each player's number in place of the copied pips.** Every track
  starts at 100 on screen (display only), so nobody reads a minus sign. The numbers are 14px in
  the secondary parchment; the viewer's own score is deep gold, the colour of their square in Your
  standing's strip. The dummy's rank stays an empty row.
- **Live and the same for everyone:** each claim counts the moment it lands.
- **Sealed peers.** The viewer's own peers gained this round show on their own box: a grey lock
  and "+94" after the number, summed when several go to one track (two Hailing From tiles carry
  two hearts). Every other player's show as one short line each under the board, never on the
  boxes: lock, the player's name and shape, "+94", ANY, "when the round ends".
- **The round's end:** Your standing gets the blue dot when a round's peers land; the board has no
  ↑↓ arrows.
- **Ties:** one line under the board, only when two players are level on a track: "bob and dave
  are level on Knowledge at 176: bob finished claiming first, so ranks higher." The closing's
  final board and the Rankings sheet read the same.
- **The help** keeps two scoring lines: each track has its own score and the highest ranks first;
  every asset you hold costs 5 on every track. It explains no number a screen shows, never
  mentions lateness, and leaves ties and a peer's track to the screens that show them. The ANY
  spending text goes, and "Make, take or ANY" becomes make, take or no asset. Keep "linked" for a tile's two shared assets and the short room-kept clause
  in the marginalia line (both settled on the board).
- **Stale gold:** deep gold no longer marks the top rank anywhere. Drop "top rank" from deep gold's
  roles in `frontend/src/app.css` and `docs/STYLE_GUIDE.md`, and delete the unused `topRanks` in
  `frontend/src/lib/tableHeader.ts` (and its test).

## Where it lands

- **New:** `game/prologue_points.go`, the pure totals and the `slotPoints` mirror, over
  `game/testdata/prologue_slot_points_cases.json` (from the tiles item) and a new
  `prologue_points_cases.json`; the TS totals beside `slotPoints` in
  `frontend/src/lib/prologue/points.ts`, reading the same cases. The server ranks with the Go
  one; the client draws the live board with the TS one from the sheets read.
- `game/prologue_rankings.go`, `handler/prologue_ranking.go`, `handler/prologue.go` (the last
  claim), `TrackBoard.svelte`, `StandingStrip.svelte`, `PrologueView.svelte`,
  `shared/StandingsRecap.svelte`, `table/RankingsSheet.svelte`, `projectedRankings.ts`,
  `PrologueHelp.svelte`.
- **Seeds:** `prologue_ranking` in `handler/dev_prologue.go` has no step left to seed. Replace it
  (round 3 with one claim left is the useful state), update `prologue_seeds.spec.ts`, and fix
  the seed list in `docs/DEVELOPMENT.md`, which describes `prologue_ranking` as "a declare step open".

## Done when

- The points cases cover every rule above at two to five players, and Go and TS agree on them.
- A full Prologue run (integration) ends round 3 straight in the closing with rankings by points,
  ties by last claim, and no route left for declaring or spending.
- Another player's sealed track never reaches a viewer before its round ends (the peer-track
  item's test still passes).
- `make check-fast`, the handler integration suite and the Prologue e2e specs pass.

## Screens to shoot at 375px

- Round 1 before any claim: every track at 100.
- Round 3 as the claimant after claiming a peer (the grey mark on their box), and as another player
  (the line under the board); a two-heart claim summed.
- The closing's final board with a tie line, and the Rankings sheet.
- Your standing collapsed after a round ends (the blue dot).
- The help open on its scoring lines.
- The title bar through round 3 into the closing.
