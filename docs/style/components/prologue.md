# The Prologue

Four screens (`phases/PrologueView`, with `prologue/ChoiceStatus`, `RankingsRow`,
`TrackBoard` and `ClosingStage`; the board's sheet is the title bar's `RankingsSheet`) were built to the
Round 8 boards. What they decide:

- **One heading per screen, and the page draws it.** The who-line and the step
  heading above the play area ("Choose a tile",
  "Get ready for the Main Event") come from
  the `waitingOn` state `PrologueView` writes. Nothing inside draws a heading of
  its own, and no line says the stage or whose move it is again: the title bar
  names the stage ("Prologue · Round 2"), the clocks on the player chips say
  who has not finished.
- **A screen is ordered by its decision.** The board and the rules (as shut
  disclosures) come first, then the choice and its main button. Anything that
  would not change what a player chooses goes under the button: the closing's
  recap is an overview of the Main Event, so it sits below "I'm ready".
- **Pieces keep their boxes; groups lose theirs.** A tile, a hand card and a
  player on the board are pieces. The status line, the hand, the list of players
  to order and the recap are space and hairlines. Selected is the bright-gold
  border and nothing else (a tile you opened, a card you placed, the title you
  chose).
- **The round is the title bar's, and the status line states only the ask.** Choosing is
  three rounds in which everyone with no claim yet claims at once. The title bar names
  the open round while it lasts ("Prologue · Round 2", from the server's claim counts;
  "Prologue · Asset Creation" only while the round is not known), and the status line
  under the heading holds no round and no count of tiles chosen (owner, 2026-12-09).
  On your move it reads "Claim one tile from any category." beside your pips. A player
  who has claimed in the round, and a spectator, are drawn the faded copy of the first
  player still to claim, so they read the same line beside that player's pips. Several
  players can be owed at once, so the who-line can name them ("Your move · also bob and
  carol", "Waiting on bob and carol") and the watcher's copy is of the first of them.
  (Amended 2026-12-11: the also-line names one other, so it reads "Your move · also bob and
  others".)
- **A pip is a tile in miniature.** `choicePip.css`. A filled circle is for
  status dots ("new", "online") only; anything that answers "how many" or "which
  one" takes another shape.
- **A code is plain text.** On a tile, a slot you would take is the take blue with
  the holder's shape after it; the category rows read "POW · KNO".
- **A dash is a slot that brings no asset.** Every slot is a glyph and a code: the glyph
  is the asset you get, the code is the track. A slot ANY (the card is yours, or was made
  or moved this round) makes and takes nothing, so its glyph is a short dash
  (`NoAssetGlyph`: one stroke, `M8 12h8`, shorter than Tabler's `minus`) at 13px, in the
  asset icon's place and the slot's own ink, then the code ANY. A heart's slot also reads
  ANY (its track is not chosen yet) and keeps its Peer icon. The claim sheet's "Nothing to
  take" step, the detail rows under the grid and the chat's "gained a rank on ANY track"
  line wear the same dash. The dashed outline (the empty marginalia slot, the
  dummies' slots, a cancelled die) stays the family for "an empty
  space to fill"; the dash means "nothing here", so the two are never swapped (owner,
  2026-12-10, replacing a dashed square that read as an open slot). Never a dashed shape,
  the ∅ sign (a fallback font), or a strike (reads as refused).
- **The screen never says "wild", and never calls ANY a rank, a card or "an ANY"** (owner,
  2026-12-10). POW, KNO, EST and ANY are symbols: in prose always the styled code
  (`.track-code`), taking no "an" and no plural "s" (never "ANYs"). A count goes after the
  code in a label ("ANY 3") and before it in a sentence ("2 ANY"), never with a "×". What a
  player holds and spends is the code itself; "rank" is only a position on a track.
  `prologueScreens.test.ts` renders the Prologue's copy and fails on the old words. The layout carries it: the asset side of a row says what happens to the
  asset ("You already hold *X* — nothing to take"; "carol's *X* is new this round —
  nothing to take"), and ANY appears only where the tracks are shown. So the claim
  sheet's step for a no-asset slot is titled "Nothing to take", with its reason on the
  line below; each detail row under the grid leads its ranking side with the podium
  (`LogMark family="ranking"`, 16px, the glyph the Rankings row wears), then the
  weight, then the track ("ANY TRACK" for a slot ANY); and the chat reads "gained
  ANY, with no asset" (or "gained 2 ANY, with no assets").
- **The claim sheet says what you claim before the asset it gives you** (owner, 2026-12-15, DECISIONS,
  Screen anatomy, "Laws and rumors explained"; the "Name the new … asset…" wording for an asset that goes
  to another player is the design session's call there, not ruled on). A law or rumor is written first, in a step
  named after its tile ("A popular law", "An old rumor"; the article follows the name), then "The
  resource it gives you"; a title is added to the main character ("Your main character's title"),
  then "The artifact it gives you". Hailing From has one step before its cards, "A holding in your
  homeland". The card steps keep "Your new holding" and the like. The first step opens, and the steps
  can be opened in any order. Every sheet opens with one sentence under its title saying what is
  claimed: a title's is the book's own, the others are the sheet's own (`ClaimSheet.opening`), never
  the tile's description, which the tiles would then draw twice. Every box that names a new asset says
  its type, "Name your new resource asset…" (`assetNamePlaceholder`), or "Name the new resource
  asset…" where the asset goes to another player (Propose Decree's resource, Spread Propaganda's artifact and
  the peer Host Festivity's host introduces: decided from the plan's recipient, `planActors`).
- **Every tile is one height.** The grid is two columns at every width, so each
  name and both slots fit on one line from 360 to 440. The two slots sit in equal
  halves, so the codes line up in columns down the grid. A claimed tile says
  "Claimed by" in the slots' place rather than under them, on one line: a long
  claimer's name ends in "…". A tile whose two slots are both ANY says nothing more: its
  two dashes already do (owner, 2026-12-10; it once carried a "Both ANY" note).
- **The board** draws a player as a shape and a name in a piece, and under it the
  player's number on that track, from 100 (display only, so nobody reads a minus
  sign): 14px in secondary grey, the viewer's own in deep gold (the colour the
  Rankings sheet's own boxes wear too). A heart gained this round is sealed until the round ends:
  on its holder's own screen it is a grey lock and "+94" after the number on the box of
  the track they picked; to everyone else it is one short line under the board (lock,
  name, "+94 ANY", "when the round ends"), never on a box, because a mark on all three
  of a rival's boxes would read as all three gaining it. While the rounds run the board
  says nothing about a tie; the closing's final board draws one generic line, only when it
  has one ("Ties go to whoever finished claiming first.", `prologue/tieLine.ts`). There are no arrows on the live board
  and no step where anyone orders players: the last claim ranks every track at once.
- **Rankings** is where a player watches their standing: the podium in the title bar from
  the Prologue's first round (through the closing), whose sheet is the live board for the real
  viewer (never the copied player), and in the Play pane a link row, "Rankings ›", with the
  tracks in full as its subtitle ("Power · Knowledge · Esteem"; `RankingsRow`). No Now/After
  chips in the Prologue, and no blue dot for a claim or a round's end (owner, 2026-12-11).
- **The tile's own asset is a row, not a number in the heading.** An opened tile leads with the
  asset every tile in its category makes, drawn like the card rows: "An artifact no claim can take"
  (a holding, a resource), podium, "+7 ESTEEM". The asset is made unlinked to any card, so no Prologue
  claim can take it, which is why its number is small; it says "no claim", not "untakeable", because a
  Main Event plan can, and never "you", so it reads the same in every seat and in a copy (owner,
  2026-12-11). A claimed tile's row names the asset the claim made and "— owned by alice", no number;
  its card rows read "— held by alice" (a held asset can still change hands, an owned one can't). The
  category heading names the tracks its cards feed and carries no number.
- **The recap is shared.** `shared/StandingsRecap.svelte`: a board, Laws and Rumors
  as two › rows (between the board and the players, owner 2026-12-15), then a row per player with their
  assets by type and a ›.

`prologueScreens.test.ts` checks what these emit, and that no screen draws a
heading; `tests/e2e/prologue_screens.spec.ts` reads the painted result.
