---
title: "Redesign: the Prologue screens"
order: 50
---

The owner signed off the mockups on 2026-11-28. They are the Round 8 boards on the private design
canvas: its link is in the private decisions file, under "Screen anatomy". The rulings, with the
alternatives that lost, are in that file's "Screens outside a plan" block. Read it first.
**Build from the boards marked "Proposed", and the signed-off option on each comparison board:**

| Board | What it settles |
|---|---|
| `R8ChooseWaiting`, `R8ChooseMove` | choosing, as a watcher and on your move |
| `R8TrackCodes` (the plain option) | track codes on a tile |
| `R8StandingStrip` (option D) | "Your standing" |
| `R8ChoicePips` (option B) | the three choices |
| `R8RankProposed` | ranking on a track |
| `R8PlaceProposed` | ordering the unranked players |
| `R8ClosingProposed`, `R8RecordRows` (option B) | the closing |

What changes, in short:

- **One heading per screen.** The table page already draws the who-line and a heading above every
  phase (the stopgap `phase-heading` in `routes/table/[id]/+page.svelte`). Keep that one, and delete
  every heading the Prologue draws itself ("The Stage is Set.", the placer's "Set-aside placement",
  and so on). The step labels in `prologueWaitingOn` become the headings: "Choose a tile",
  "Spend ANY cards on Power" (each track in turn), "Order the unranked players on Power" (each track
  in turn) and "Get ready for the Main Event".
- **Say it once.** Cover the title bar and the heading, and cut any line left that names the stage or
  whose move it is. This removes the turn card's "bob is choosing" and the closing's ready roster:
  the clocks on the player chips already say who isn't ready.
- **Order by the decision.** Rules explainers (shut disclosures) go *above* the choice: "How the
  rankings work" moves above the cards. The closing's "The stage is set" recap goes *below* "I'm
  ready", because it's an overview of the Main Event, not part of getting ready.
- **The ordering step:**
  - "Set-aside" as a noun leaves the UI.
  - The button is "Confirm order", and the error is "Couldn't save the order."
  - The list holds names and arrows only. The board above it shows each player's tentative rank, in
    a dashed outline.
  - The title is "Prologue · Power ranking" (`tableTitle.ts`; update its comment, which still points
    at a question that has been deleted).
- **The three choices are a tile in miniature:** 12 by 8, with a piece's corner. Each is deep gold
  while held and hollow once spent, and still moves to the category header. A filled circle is now
  reserved for status dots (new, online). `shared/choicePip.css` stops using `--radius-dot`.
- **"Your standing" is a disclosure row:** the rankings' log mark (the podium), then "Your standing"
  in main text. Its subtitle reads POW, KNO and EST, each with five small squares and your rank
  filled.
- **Track codes are plain small capitals with no box.** A slot you would take is in the take blue,
  with the holder's shape after it. The category rows read "POW · KNO".
- **The closing's recap is a component the end screen will reuse** (`redesign-phase-screens`):
  - the track board;
  - a row per player, with asset counts by type (`AssetTypeIcon`) and a › that opens their retinue;
  - Laws and Rumors as two › rows side by side, each with its log mark and count, each opening its
    tab on the Public Record, with no "new" dot of their own.

  The recap's own laws-and-rumors block goes. Build the component so it takes the board and the
  players as data, and doesn't assume the Prologue.
- **Status words** such as the checklist states become small uppercase secondary text. Violet goes.
- **Groups** lose their boxes; game pieces keep theirs.

**Files:** `phases/PrologueView.svelte`, `phases/prologue/*`, `phases/ClaimChoiceModal.svelte`,
`shared/WeightMeter.svelte`, `shared/trackCode.css`, `shared/choicePip.css`, `lib/tableTitle.ts`, and
a new shared recap component.

**Open to the builder:** how a › row opens a Public Record sub-tab from Play, if nothing does that
yet. Say what you chose in the PR's "For the owner" section.

**Done when:** the PR has screenshots at 375px of each Prologue stage, as a watcher and on your
move, compared with the boards.
