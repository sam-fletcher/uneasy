# redesign-phase-screens: the lobby, Shake-Up, ending vote and end, built to the Round 8 boards

Branch `claude/redesign-phase-screens-63cf92`. Builds `docs/work/next/redesign-phase-screens.md`
(deleted here). Every ruling is in the private decisions file ("Screens outside a plan"); the boards
are the Round 8 canvas. The Prologue half was #151, whose `StandingsRecap` the end screen reuses.

## What changed and why

- **One heading per screen, drawn by the table page.** The lobby's `waitingOn` state now gives the
  headings "Gather the table" (under "Waiting on 1 more player") and "Start the Prologue"; the
  Shake-Up's open-spend step is "Spend a token" (was "spend tokens"); the end gives "Final standings"
  with **no** who-line. For that last one `WaitingOnState` has an explicit `alone` flag, which only the
  ended branch of the page sets; `stepHeading` returns an alone heading (and `StepHeading` omits the
  who-line) only when it is set. An empty waitee set with a step label and no flag is still `null`.
  (The first version keyed on "a label and no waitees", which the Main Event produces whenever its
  acting set is empty, and so drew a bare step label in plans. Review caught it; a test now runs every
  row-state kind with an empty acting set and expects no heading.)
  Deleted: the lobby's "Is everyone here?" / "You're seated…", the Shake-Up's "Shake-Up", "Rolling
  for …", "Open spend" and "Announce a spend", the vote's "How does the game end?", and "Game Over"
  and "Final Rankings". "The table", "While you wait" and "Token pools" became 12px sub-headings, so no
  screen has a second 18px line (a test fails one).
- **Say it once.** Gone: the vote's "Still waiting on …" line and "Yours is one of the ones missing",
  the Shake-Up's "Your tokens: N", the act track's step word, the spender's "Others can still react —
  waiting on …", and "It's not your turn yet — waiting on …" (the turn-order rule stays).
- **Ordered by the decision.** Shake-Up: the act track, then "About the Shake-Up" and "What can
  happen?" (both shut in every act, one list), then the token pools, then the announce chips and
  "Announce". The lobby's one sentence and the host's button come first, then "The table", then
  "While you wait".
- **The act track:** a finished act carries a tick (`aria-label="done"`), the one in play keeps the 2px
  gold line, and the cells sit at the top so the track never changes height.
- **The end screen** is "Final standings", one line, then `StandingsRecap` with the final board and
  the players' retinue rows. It gets `assets`, `laws`, `rumors` and the three open-callbacks from the
  page, the same as the Prologue's closing. Dummies' ranks are empty and nothing is renumbered
  (`TrackBoard`'s doing, unchanged).
- **The at-risk triangle** leaves the player chips once the game has ended: the page passes
  `PlayerRow` an empty map in the `ended` phase, as it already did in the lobby.
- **The Public Record's E / K / P pips** are 20px squares with a piece's corner (`--radius-piece`);
  the circle is gone.
- **Raise / Lower / Let it stand** replace "+1 (costs you 1 token)", "−1 …" and "Let it stand", on one
  line as the board draws them, stretched to one height. The labels never change: a pressed "Let it
  stand" greys and its accessible name says "You let it stand" (the longer visible label wrapped at
  109px and grew the row from 44px to 66px; the e2e pins it). The option chips lose their trailing full
  stop and the group has an accessible name. The token pools' names (`TableRoster`) are body size, as
  the boards draw them (it has no other user).
- **What a reaction costs is said once, above the buttons** (review, from the order-by-the-decision
  rule: a price bears on the choice). The reactor's line reads "Cost: 1 token. Each token of yours you
  spend raises or lowers it by one: raise it to make carol pay more, lower it to help, or let it
  stand." The announce line reads "Pick one option. It costs one token. Others may spend tokens of
  their own before you commit, each raising or lowering the cost by one." The board's "may raise or
  lower the cost by one" read as a cap of one; ADR-008 §1 and the book's step 2 say any number of
  tokens, each moving the cost one step, each burned. The floor of 1 is unchanged.
- **The at-risk rule is a function now** (`atRiskForPhase`, `lib/tableHeader.ts`, unit-tested) and the
  e2e checks the chips *do* carry the triangle mid-game before asserting they don't after the end.
- **One `.sub-heading` recipe** (`shared/subHeading.css`) for the lobby and Shake-Up; the Prologue's
  `ClosingStage` and `PrologueHelp` still carry their own copies (see Noticed).
- **Dead code gone:** the Shake-Up's `pendingReactorNames`/`pendingReactorIDs` and `endgameVote.ts`'s
  `iOwe`/`pendingNames`. The vote's live region is the tally alone.
- **The shared left edge.** `.phase-heading` is 16px from the sides for every phase it heads, the
  `.prologue` modifier is gone, and the lobby, Shake-Up and end views pad 16px from the sides with 24
  above (they were 12 and 16). Checked at 375px on the lobby (three states), the Prologue (unchanged,
  already 16), the Shake-Up (every step) and the end. The Main Event never used `.phase-heading`.
- **Copy** is as the boards draw it, apart from what follows under "Behaviour changes".

## How it was verified

Against this worktree's own build (`make build`, port 8147, a private database):

- `make check-fast` passed: Go vet, deadcode, Go tests, svelte-check (0 errors), Vitest (2488),
  hook tests, tracker check.
- New or rewritten tests: `lobbyShakeupEnd.test.ts` (no heading of its own on any of the four; the
  order; the explainers shut in the first act; the tick; the recap on the end screen with real track
  places; the sentence per lobby state; no 18px line; one sub-heading recipe; the 16px edges; the
  vote's live region), `stepHeading.test.ts` (no heading for an empty acting set in any row-state kind;
  `alone` only when the state says so), `StepHeading.test.ts`, `tableHeader.test.ts`
  (`atRiskForPhase`) and a pip-corner test in `PublicRecord.test.ts`. Mutation checks, each failing its
  test and then restored: the pip back to `--radius-dot`; the tick off; the `alone` gate dropped; the
  at-risk rule without `ended`; `.phase-heading` back to 8px padding; the pressed label back to "You
  let it stand" (e2e: the row grows 44 to 66px).
- e2e against the private server, all passing: `shake_up` (a spend as spender and reactors, the
  unaffordable raise, the end), `lobby_invite`, `player_join`, `ending_vote`, `prologue_screens`,
  `prologue_claim`, `disclosure_rows`, `start_prologue`, `public_record`, `table_shell`, `smoke`,
  `main_event_seed`, `play_steps`, `tone_coalescing`. The end was reached by playing a seeded
  Shake-Up out over the API (`playShakeUpToEnd`).
- Looked at at 375px as the mover and as a watcher for the lobby (host, guest, one seat), the Shake-Up
  (roll, announce, react, commit), the vote (before and after voting) and the end, beside each board
  (in the PR).

Not run: `make test-integration` (no Go changed), the plan e2e specs (they don't touch these screens
or `.phase-heading`), real devices, tablet and desktop widths of these screens.

## Behaviour changes to look at before merging

- **The vote sits at 8px from the sides, the board draws 16.** The vote lives inside the Main Event's
  step column, under that column's own heading (8px). I gave the panel no side padding so it shares
  the heading's edge. Moving both to 16 is a change to `MainEventView`'s `.scene-panel`, which every
  plan's steps sit in, so it is outside this piece.
- **The vote drops its "third option" sentence** ("There is also a third option — play another 13
  rows — but it's not available yet. Submit Feedback…") and "Yours is one of the ones missing". The
  board draws neither. The first was an invitation to ask for a feature; if the owner wants it back it
  is one line under the lede.
- **"You may change your vote until the last one lands" stays,** after a vote is cast (the board draws
  the state before one). It is a rule a player would decide differently with, so it is above the
  decision's test; it now shares the tally's paragraph.
- **The Shake-Up's cost wording is new copy that states a rule** (see "What a reaction costs" above;
  source: the book's step 2 and ADR-008 §1), in the announce line and the reactor's line. It differs
  from the board's, which the owner's designer drew as "by one" with the cost on neither.
- **The spender sees nothing under the cost while others can still react,** where it said "Others can
  still react — waiting on bob". The who-line above says it.
- **The option chips lose their trailing full stop** ("Take a peer asset", not "Take a peer asset."),
  as the board draws them. The server's descriptions keep it; the chip strips it.
- The lobby's guest line no longer names the facilitator in a sentence ("alice will start the game…");
  the who-line says "Waiting on alice". `STYLE_GUIDE.md`'s "roles are named, not worn" rule still holds.

## Open questions for the owner

None. (The question about the Raise/Lower token cost was answered in review: it is stated above the
buttons, above.)

## Noticed, not fixed

- `ClosingStage` and `PrologueHelp` (the Prologue) each carry their own `.sub-heading`; they could use
  `shared/subHeading.css` too. Outside this piece's files.
- `.phase-heading` sits above the Prologue, lobby, Shake-Up and end but the Main Event draws its own
  heading inside 8px padding, so the Main Event's steps and these screens still differ by 8px at the
  left edge. A later piece could give `.scene-panel` 16px.
- The lobby's notifications row shows "BLOCKED" in headless Chromium (no permission), where the boards
  draw "OFF"; both are the same orange state word.
