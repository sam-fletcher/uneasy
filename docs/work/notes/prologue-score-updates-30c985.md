# Prologue score updates (claude/prologue-score-updates-30c985)

## What changed and why

A playtester claimed a title and was confused when their rankings moved: the "+7 EST" in the
category heading was the loudest number on screen, and right after the claim "Your standing"
showed the next player's standing (the screen had become that player's faded copy). The five parts:

1. **The tile's own asset is a row in the opened tile** ("Make a new artifact", podium, "+7 ESTEEM"),
   first, drawn like the card rows (`ownAssetRow` in `prologue/points.ts`). The heading keeps only the
   tracks' codes. A claimed tile's row names the asset the claim made, "— owned by alice", with the track word and no number (card rows keep "— held by"; owner's ruling, 2026-12-11). `ownAssetOf` finds the made asset by order, since nothing stores which claim made which asset (a claim row carries no asset id): a player's claims on a sheet by claim id against their unlinked assets of the sheet's type by asset id. Fragile if another unlinked asset of that type were ever created during the choosing; none is today. If not found the row says "An artifact — owned by alice". `sheetOwnCode` and
   `.sheet-own` are gone.
2. **"held by", not "now held by"** on a claimed tile's rows. "Already held by" is untouched.
3. **No tie line on the live board.** `TrackBoard` draws one generic line,
   "Ties go to whoever finished claiming first." (`TIE_LINE`, `prologue/tieLine.ts`), only on the
   closing's final board (`scores`) and only when it has a tie. The end screen still draws none.
   `LiveBoard.claimed` (used only for the old per-tie filter) is removed.
4. **The podium from the Prologue's first round, through the closing** (`podiumShown`). In the Prologue
   the sheet is the live board (or, in the closing, the final board) for the real viewer, with no
   Now/After chips and no warning (`RankingsSheet`'s `prologue` prop, `prologueSheetBoard`).
   No blue dot for a claim or a round's end: `latestRankingUpdate` is still null in the Prologue, and
   the row-1 dot from the Prologue's own update is unchanged.
5. **`RankingsRow` (was `StandingStrip`) is a "Rankings ›" link row** (`ChecklistRow`, `action="navigate"`) with the subtitle
   "Power · Knowledge · Esteem". No pips, no inline board, no dot.

**The seam: how the board reaches the title bar.** The board is built in `PrologueView` from its own
reads (`standing`, `cards`), which is where the claim-event / read race is reconciled
(`newerStanding`, `takeSheetsRead`). Chosen: `PrologueView` *publishes* its board into a small store
(`prologue/boardStore.svelte.ts`, `prologue.board`, a view `attach`es to it; beside the round store in the page-owned
`PrologueTable`), and the title bar's sheet reads it. Rejected: lifting `standing`/`cards`/`claims`
and their reconciliation to the page — a large move of the most race-prone code in the view, and a
second copy of the rules for which read wins. With a publish, the sheet cannot disagree with the Play
pane, and a broadcast or round end that updates the view updates the sheet. `PrologueView` stays mounted
behind every pane (`ShellColumn` hides with `visibility`), so the board keeps up while the player is in
Chat. `boardToPublish` (pure) picks live while choosing, scores while closing, and nothing while the live board is only the all-100 stand-in (before the first read or after a failed one). `attach`'s release clears the board only if that view still owns the store, so a remount that attaches before the old view's teardown isn't wiped.

**The real viewer, never the copy.** `PrologueView`'s `cards` is the real viewer's read; the server
sends a peer's track only on the viewer's own rows, and a copy changes `screenPlayerID`, not what was
read. The sheet takes `currentPlayerID` (real viewer) and has no copied-player prop, so their own
sealed peer is on their box and everyone else's is the public line (unit test with a "leaked" other
track; e2e from alice's and bob's seats).

**What `refreshProjectedRankings` does in the Prologue.** Nothing useful: it re-reads the Main
Event's projected board. In the Prologue the page's `openRankingsSheet` instead calls
`prologue.board.refresh()`, which re-reads through the view's own reconciling `reload()`, so a slow
answer cannot roll the board back past a newer claim. Both the podium and the Play row go through it
(`RankingsSheet`'s `open` is bindable and the effect on open fires `onOpen`).

**Two at once.** A claim's broadcast landing with the sheet open, and a round ending with it open, are
both e2e tests (the board updates in place; at the round's end it shows the server's standing).

**Deploy:** client-only; no migration, no payload change. An old tab keeps the old Prologue screens.

## How it was verified

Against this branch's own server (private database, port 8187):

- `make check-fast` (svelte-check, eslint+knip, prettier, Go unit, Vitest 4378 tests) passes.
- e2e: new `prologue_score_updates.spec.ts` (6 tests) plus the specs that mention touched things,
  updated where they pinned the old screens: `prologue_points`, `disclosure_rows`, `prologue_screens`,
  `prologue_slots`, `rankings_sheet`; and run unchanged: `prologue_copy`, `prologue_claim`,
  `prologue_peer_track`, `prologue_seeds`, `prologue_reconnect`, `seen_across_devices`, `plan_rows`,
  `shake_up`, `start_prologue`, `table_shell`. 73 pass.
- Every new test was bitten (`make bite`): podium phase, own-row number on a claimed tile, live tie
  line, closing tie line, generic wording, Rankings row title, the sheet's Prologue branch, own sealed
  peer vs another's, gold colour, `boardToPublish`, the store's unregister, `prologueSheetBoard`. The
  e2e-only parts were bitten with one rebuild each: "held by", the own-asset row, the row opening the
  sheet, and the refresh on open.
- 375px before/after screenshots, read one by one (PR body).

Not run: `make test-integration` (no Go change). Nothing was run against a real phone or Safari.

## Behaviour changes to look at before merging

- A copy's Rankings row is faded with the rest of the copy but still tappable (`data-reads`), as the
  brief said "a copy draws the row as it is".
- The podium shows before any claim (round 1, nobody has claimed): the sheet is a board of 100s.
- Opening an old-tab game across the deploy: nothing breaks, the tab just keeps the old screens.
- The sheet's board before `PrologueView` has published (first paint) is the plain empty ladder for a
  moment; it fills as soon as the first read lands, and opening asks for a fresh read anyway.

## Open questions for the owner

None new. The existing question `prologue-rankings-sheet-shows-no-points.md` is partly answered for
the Prologue (the sheet shows the live and final boards there) and still open for the Main Event, where
the sheet stays the plain ladder, so I left it.

## Review round

After the coordinator's review: the store's release is owner-guarded (test fails without it); no board is
published over a failed first read; `TrackBoard`'s unused `viewerID`/`showTrackNames`/`eyes` are gone;
`StandingStrip` is renamed `RankingsRow`; the closing e2e now seeds a tie (always asserts the line); the
refresh-on-open e2e counts cards reads after the page's own load, so only a read the click started counts.

## Noticed, not fixed

- The claimed own row uses "you" for the screen player like the card rows do ("— owned by you" on your own screen, the copied player's in a copy); the ruling named only alice.
- The unrelated PR #438 files (`HelpButton`, `RetinueSheet`, ...) were not touched.
