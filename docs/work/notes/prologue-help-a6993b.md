# The Prologue's help, rewritten for the simultaneous rounds

Branch `claude/prologue-help-a6993b`, stacked on piece 4 (`claude/prologue-rounds-4-f596bd`,
PR #411). It changes only the help's words (`PrologueHelp.svelte`) and the tests that pin them,
and merges after pieces 1 to 4.

## What changed and why

The four Prologue PRs each patched the help line by line, and the body ended up describing the new
Prologue in the old one's shape. I assessed both variants against how the Prologue now works
(the private DECISIONS entry "Simultaneous Prologue rounds" and its 2026-12-10 rulings, RULINGS
"Prologue") and rewrote them.

### The assessment

The help is two `HelpDisclosure`s in `PrologueView`:

- **"How the Prologue works"** (`variant="choosing"`), above Your standing on the choosing screen.
  It shows in all three rounds, on a claimant's own screen and on a watcher's copy.
- **"How the rankings work"** (`variant="ranking"`), between the board and the hand in each
  declare step: Power, Knowledge, Esteem.
- **Closing has none,** and needs none: its checklist asks for each thing when it's due.

**What was false (at piece 4's head before its ANY wording pass, most of it since fixed there):**

- The unit was a card or a rank: "each of its 2 cards does something for you", "A card you make or
  take is added to your hand", "The ranks you gather", "Each rank marked ANY", "The cards everyone
  has gathered". The owner ruled on 2026-12-10 that the unit has no noun. Piece 4's pass (b91b66f8)
  fixed the ANY lines; "cards" stayed in the make/take/ANY bullets.
- **The legend's header, "When you make a… / It raises your…".** A take counts too, so it is false
  for every take.
- **The legend implied the tile's own asset counts.** Read with it, a Hailing From tile's holding
  "raises your Power", but that asset is unlinked (RULINGS "Prologue"): it counts toward nothing and
  can't be taken.
- "You get three choices … spend them however you like": "spend" is now ANY's verb (2026-12-10).
- "the usual four once everyone has claimed" was true; the paragraph's problem is below.

**What was missing:**

- **That an asset you make can be taken from you in a later round, and that its count goes with
  it.** This is the reason a take matters and the reason ANY's "can't be taken" is worth saying.
  The old body said a take moves an asset, but never said what that costs its holder.
- **That only the two linked assets count, not the tile's own.**
- **In the ranking body, how a ranking is counted** (the board shows beads but not what a bead is).

**What was in the wrong step:**

- **The marginalia-room paragraph.** It bears on writing marginalia in the retinue, not on choosing
  a tile, and the blocked "+" already says why, where it applies. The schedule is cut, and a short
  clause on the marginalia line keeps that line true. See the question below.
- **"You can edit your assets … in your player menu (top of the screen)".** The rule is the book's
  "add them whenever you have an idea". The pointer is about the app, and Help explains the game,
  not the app. It stays as the last line, in game terms only.

**What was longer than a player needs:**

- The choosing body was 1195px tall at 375px (now 1031px).
- Three paragraphs said the same rule three ways: the make/take/ANY intro, "Each card on a tile
  you claim does one of three things", and the bullets.
- **Each bullet carried its own rule-of-thumb, which repeated the next one:** the take bullet's
  "one made this round can't be taken until the next" is the ANY bullet's "made or taken this round".
- "Once you have claimed, you wait for the others" and "no one goes first" restate the heading
  and the screen.
- The ranking body's "Each POW, KNO and EST you hold counts toward its track" repeats the board.

### The principles, and where they come from

1. **Keep a line only if a player would decide differently, or more confidently, having read it.**
   Otherwise cut it, and never describe the steps the app walks a player through. (DECISIONS,
   Screen anatomy, "No text explains a procedure the app walks a player through", 2026-12-03.)
2. **Help explains the game, not the app:** a sentence that says what a button or mark does goes.
   (DECISIONS, The Help panel, 2026-12-04.)
3. **Rules sit above the choice as a shut disclosure, titled as the player's question.** The body
   doesn't restate the panel below it, and it's written for watchers too.
   (DECISIONS "A screen is ordered by the decision it asks for"; STYLE_GUIDE "Local help".)
4. **The player's terms, briefly: a few named rules, not a wall of text.** "How preparing a plan
   works" is the owner's model: a bold gold lead-in per paragraph, one rule each. Its first draft
   "explained the mechanism and was rejected as a wall of text". (DECISIONS round 15;
   `plans/PrepareHelp.svelte`.) The duel's "How a bout works" (owner's wording, 2026-11-29) does
   the same under small headings.
5. **Scene-setting is allowed and stays:** the Shake-Up's opening paragraph and the scene-setup
   help both set the scene before their rules (DECISIONS 2026-12-03, "The disclosure's first
   paragraph, the finale's scene-setting, stays"). The Prologue's two ledes are kept word for word.
6. **The 2026-12-10 wording rules:** no noun for the unit; codes styled, with no "an" and no plural;
   "rank" only as a position; never "wild"; "spend" for ANY; the tie ladder unexplained.
   (DECISIONS "Simultaneous Prologue rounds"; the brief.)
7. **Italic means an asset only; game terms in Help are plain.** (DECISIONS, inline text, 2026-11-24.)
8. **The legend stays.** The owner kept the lede, the legend and the rankings copy in this
   disclosure (archive `PROLOGUE_UX_ROUND2_PLAN.md`, ruling 9). I kept the table and made its
   header true rather than cutting it.
9. **Stating a rule cites its source beside it** (the `work-session` skill), so the header comment
   names the rulings each rule comes from.

### The rewrite

**Choosing:**

- the two ledes, unchanged;
- **Three rounds** (first come, first served; any mix; the next round opens once everyone has
  claimed);
- **Make, take or ANY**, introducing the tile's two linked assets, then a three-line list;
- **What counts**:
  - linked assets count toward a ranking, by the legend;
  - the tile's own asset counts toward none and can't be taken;
  - a taken asset takes its count with it, a peer's ANY included, and only ANY that came with no
    asset can't be taken;
- the legend, headed "Linked asset / Counts toward";
- **When the rounds end** (Power, then Knowledge, then Esteem; spend ANY as each comes up; ties
  are broken automatically);
- the book's "fill in as ideas come" line. It says an asset that can still be taken keeps room
  for the taker's note, and gives Closing's two hard gates: a named main character, and at least
  one marginalia on every asset.

**Ranking:**

- how a ranking counts (linked assets plus ANY spent; more is higher);
- the order;
- only ANY doing work on a ranking is gone for the next, and the rest comes back;
- everyone can see what the others have left, so you might hold some back;
- "Ties are broken automatically."

Every ANY, POW, KNO and EST is the `.track-code` span.

**Tests** (`prologueScreens.test.ts`): the choosing body says the new rules. The new wording test
renders both bodies and fails on:

- "rank", "ranks", "card", "cards", "an ANY", "ANYs" or "wild";
- any code in plain capitals;
- any line that names a rung of the tie ladder.

It keeps piece 4's whole-Prologue wording test, with its help assertion moved to the new text.

### After the coordinator's review

- **Hearts.** "ANY can't be taken" was false for a heart, whose peer is a takeable linked asset.
  The help now says a peer's ANY goes with it, and only ANY that came with no asset can't be taken.
- **Refunds.** "ANY spent on one is gone for the next" contradicted the hand strip's refund. Only
  ANY doing work is gone now; the rest comes back.
- **The marginalia line** was false for card assets during the rounds. It gains the room-kept
  clause, and the question stays open.
- **Wording:**
  - "take three titles" became "claim three titles", since Take is a game term one paragraph later;
  - "Any category" became "Every category is open", since a plain "Any" sat beside the symbol;
  - "ranked first" became "settled first", as the ranking body says;
  - Closing's two gates were added to the aside.
- **Not taken: cutting "watch how much the others still hold".** The declare step's board lists every
  player's unplaced ANY (TrackBoard's "Unplaced ANY" line, on by default; piece 4's test "lists
  everyone's unspent ANY as a count" pins it). It now reads "Everyone can see how much the others
  have left", a game fact rather than a pointer at the screen.
- The ranking body's order, refund and hold-back sentences are now pinned in
  `prologueScreens.test.ts`. Restoring the old refund-less sentence fails the new test.

## How it was verified

Against this branch's code, on a private server (port 8163) and database
`uneasy_claude_prologue_help_a6993b`:

- **`make check-fast`:** passes.
- **Vitest:** `prologueScreens.test.ts` and `ChecklistRow.test.ts` pass.
- **The wording test bites,** checked two ways, each time restoring the file:
  - putting a plain-capitals ANY back into the choosing body fails it;
  - adding "a rank" to the ranking body fails it.
- **375px screenshots, before and after, each opened and read:**
  - before is piece 4's latest help (`origin/claude/prologue-rounds-4-f596bd`, bf34622e);
  - after is this branch;
  - the choosing help in rounds 1, 2 and 3 (a claimant's own screen);
  - the ranking help in the Power, Knowledge and Esteem declare steps;
  - all from one throwaway spec driving a three-player game over the API (not committed).
- **Not run:** `make test-integration` and the e2e specs. No Go changed, and the e2e specs pin the
  disclosures' titles and positions, not their bodies (`prologue_screens.spec.ts` reads only the
  button names).
- **Not checked:** a watcher's copy. It is mechanical, the same body under the grey filter.

## Behaviour changes to look at before merging

- **The marginalia-room schedule is gone** from the choosing help. A short clause stays (question
  below).
- **"Linked" is a new word on screen,** for the two assets a tile brings besides its own (question
  below).
- **The legend's header changes,** from "When you make a… / It raises your…" to "Linked asset /
  Counts toward". Its peer row now reads "You choose where, when the rounds end".
- **The faint ties line and the "Starting rankings" sub-heading are gone.** Their content is in the
  "When the rounds end" paragraph, and the ties sentence closes both bodies.
- **The edit-assets line no longer says where the button is.**

## Open questions for the owner

- `docs/work/questions/prologue-help-room-kept-line.md`: keep the marginalia-room paragraph cut,
  or restore one line?
- `docs/work/questions/prologue-help-linked-word.md`: is "linked" the right word for a tile's two
  other assets?

## Noticed, not fixed

- **RULINGS "Prologue" (private) still has lines the rounds superseded:** turn order, committing
  hearts, and the single set-aside player. DECISIONS wins, but a reader of RULINGS alone is misled.
