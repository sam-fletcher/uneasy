# redesign-prologue — the Prologue's screens, built to the Round 8 boards

Branch `claude/redesign-prologue-5d05a8`. Builds `docs/work/next/redesign-prologue.md` (deleted
here). Every ruling is in the private decisions file ("Screens outside a plan"); the boards are
the Round 8 canvas.

## What changed and why

- **One heading per screen.** The table page already draws the who-line and heading from the
  `waitingOn` state `PrologueView` writes, so the Prologue's step labels became the headings
  ("Choose a tile", "Spend ANY cards on Power", "Order the unranked players on Power", "Get ready
  for the Main Event"), and every heading the Prologue drew itself went: the turn card's status,
  the hand's "Spend on Power", the placer's title, "The Stage is Set." and the verdict's heading.
  The title for ordering is "Prologue · Power ranking" (`tableTitle.ts`).
- **Say it once.** The turn card is `prologue/ChoiceStatus.svelte` (renamed from `TurnCard`): a
  line ("4 of 9 tiles chosen. Claim one from any category.") and three pips. "bob is choosing",
  "Your turn", the closing's ready roster and the "Nothing to spend — waiting on others" line are
  gone. The "5 of your assets need marginalia" nudge is now a › row among the disclosures.
- **Ordered by the decision.** "How the rankings work" is above the cards; the closing runs one
  sentence, the checklist, "I'm ready", then "The stage is set" (the recap) under the button.
- **Pieces and codes.** `choicePip.css` is a 12 by 8 tile with a piece's corner (no `--radius-dot`);
  `trackCode.css` is plain small capitals, the take blue with the holder's shape after it; the
  category rows read "POW · KNO". `WeightMeter` is bare bars. "Your standing" is a disclosure row
  (podium mark, title, POW/KNO/EST strip as its subtitle).
- **The board** (`TrackBoard`): shape and name in a piece, "none" in small capitals, no step word,
  arrows or active tint. It now takes only `players` and `rankings` (the rest default to none), and a
  `placing` prop lays the unranked players over the track in a dashed outline at the ranks the list
  would give them, so the ordering list is names and arrows only. "Set-aside" is gone from the UI;
  the button is "Confirm order" and the error "Couldn't save the order." (always, whatever the cause:
  the owner's wording, so a server message is not shown).
- **`shared/StandingsRecap.svelte`** is the recap the end screen will reuse: the board, a row per
  player (assets by type, › to their retinue) and Laws and Rumors as two › rows. It takes the board
  and players as data. It imports `retinueTallies` from `$lib/prologue/closing`, which the end screen
  can import as is; moving it to a neutral module is the other session's call.
- **Groups lose their boxes** (hand, placer, recap, tile detail, title chips); pieces keep theirs
  (tiles, hand cards, players on the board). A title chip is selected by the bright-gold border and
  text alone.
- `PrologueView`, `ClosingStage`, `ClaimChoiceModal` and the other Prologue files drop the
  `tokens: not migrated` marker and use only scale tokens. The claim modal's step marker was a filled
  circle holding a number, so it is a square now.
- **`routes/table/[id]/+page.svelte`**: the Prologue's heading wrapper gets a `.prologue` modifier
  (16px padding) so it shares a left edge with the content under it. The other phases' stopgap
  padding is untouched.
- **Review fixes (coordinator):** the status line is one fixed height in every state (two lines of
  its own type, clamped); the closing passes no tone for its blockers and nudges (titles are main
  text; the state words keep their colours); the ordering board shows "none" on the dashed rows;
  the ordering draft is re-seeded only when the track or the set of players changes
  (`prologue/ordering.ts`); the arrows say whom they move; `StandingsRecap` rows are plain lines
  with no › when their callback is absent; the tile's slot is its own component (`TileSlot`) so a
  take is testable.

## The call that was mine: opening a Public Record sub-tab from Play

Nothing new was needed. The table page already had `showRecordTab('laws' | 'rumors')` (it switches
the pane, then the sub-tab) and passed it to `PrologueView` as `onOpenLaws` / `onOpenRumors`; the
old recap's "View all" links used it. The new › rows call the same two props. The end screen can do
the same. Verified: tapping Rumors on the closing recap lands on the Public Record's Rumors chip
(`prologue_screens.spec.ts`, and the screenshot in the PR).

## How it was verified

Against this worktree's own build, on a private database and port:

- `make check-fast` passed (Go vet, deadcode, Go unit tests, svelte-check, Vitest, hook tests,
  tracker check).
- New: `src/lib/components/prologueScreens.test.ts`, `src/lib/prologue/ordering.test.ts` and
  `tests/e2e/prologue_screens.spec.ts` (3 specs: choosing, ranking then ordering, closing). Mutation
  checks, each failing its test and then restored: the pip radius back to `--radius-dot`; the
  board's `placing` off; the "none" badge off the dashed rows; the draft re-seeding on every
  reassignment; the status line's fixed height removed.
- e2e against the private server: `prologue_screens`, `prologue_claim` (its "0 of 6 chosen" text is
  now "0 of 6 tiles chosen"), `disclosure_rows`, `start_prologue`, `public_record`, `table_shell`,
  `player_join`, `smoke` (re-run after the review fixes: `prologue_screens`, `prologue_claim`,
  `disclosure_rows`, `start_prologue`, `public_record`, `table_shell`).
- Looked at at 375px as the mover and the watcher for choosing, ranking, ordering and closing,
  beside each board (PR).

Not run: `make test-integration` (no Go changed), the other e2e specs (they don't touch these
screens), real devices, tablet and desktop widths of the new screens.

## Behaviour changes to look at before merging

- **Tile slots show no weight bars.** The boards draw them as an approximation; the tile has never
  shown them (a `POW POW` pair only fits a 3-up tile at the 440 column cap without them).
- **The "ANY n in hand" line is gone** from under "Your standing"; the count is stated once, in the
  open board's "Unspent ANY" line.
- No "taken" chip on the recap's player rows (`retinueTallies` still computes it).
- The closing's done rows have no chevron (a chevron belongs only to a row that opens), rows keep
  their own glyphs, and the ranking board's ANY marks keep their dashed frame (a mark has no word to
  read): each is settled by an existing ruling.
- `.phase-heading` has a `.prologue` modifier with 16px padding; the other phases keep the stopgap's.

## Open questions for the owner

None.

## Noticed, not fixed

- `PrologueHelp`'s choosing body is long for a disclosure; the boards leave it as is.
- `HandStrip` still computes `onActiveCount` etc. for a caption most players never see.
- The recap's tally helper lives in `$lib/prologue/closing`, a Prologue module the end screen will import.
