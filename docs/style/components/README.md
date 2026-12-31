# Shared components

Reuse before writing new CSS — these live in
`frontend/src/lib/components/shared/`:

**A class name can pick up a rule nobody wrote for it**, and only a screenshot
shows it. When something draws with styling you didn't write, look for a
same-named rule in its own component first, then here.

- **The `.css` files here are global.** `classNamesakeGuard.test.ts` fails a
  component rule for a class one of them styles, unless the component imports
  that sheet. It doesn't read the global sheets outside this folder
  (`planPanel.css`, `peekCard.css`, `groupHeading.css`, `app.css`).
- **Svelte scopes a rule to the component, not to the element.** Two unrelated
  uses of one class name in one file share its rules, so keep placeholder prose
  off the one-word names a state also wants (`.empty`, `.done`, `.active`,
  `.small`): an italic `.empty` for "No assets yet." once slanted every empty
  marginalia slot's "+".

| file | what it is |
|---|---|
| `actionButton.css` | **the** button: main (a deep-gold fill), secondary (a deep-gold outline), greyed out; and its two button rows (`.step-actions`, which the buttons fill, and `.form-actions`, which centres them); see [Recipes](recipes.md). `buttonVariantGuard.test.ts` fails any `.action-btn` with no variant |
| `chip.css` + `Chip.svelte` | **the** chip: a fully rounded control for choosing among a few things. Selected = 2px bright gold border and bright gold text, no fill |
| `optionCard.css` + `OptionCard.svelte` | **the** option card: one choice as a full-width row with a title, a sentence and optionally a level. A control, so the neutral control border. Selected = 2px bright gold border, no fill, and a tick. Locked = a hairline and faint words, with the reason under the sentence |
| `checkbox.css` + `Checkbox.svelte` | **the** checkbox: the asset card's drawn box (24px, control border, a gold border and tick when ticked) with the words beside it and an optional explanation under them, in a tap row. There are no plain browser checkboxes; a test fails on one |
| `tapRow.css` | **the** tappable row: a 44px line with a rule beneath, no box |
| `RowMark.svelte` | the caret (a chevron down that flips up: expands in place) and the arrow (a chevron right: opens elsewhere) at the end of a tappable row, 20px in secondary text; "…" in the same place while the row waits (`busy`) |
| `Notice.svelte` | **the** notice: a mark and coloured text, no box or tint |
| `PlayerShape.svelte` | a player's shape in their colour: the five seat shapes, 12px and up |
| `ClockMark.svelte` | the waiting glyph, in two tones: see [State channels on a player row](player-row.md) |
| `BarbuteMark.svelte` | war's mark, in war red |
| `ToneMark.svelte` | the four marks a notice wears (a warning triangle, a danger octagon, a success tick, an info "i"), drawn once. `Notice` takes its default mark from it; so does anything else that needs a tone's mark, including the tick in a selected card's checkbox |
| `markRow.css` | a tone mark beside its words: the row `Notice` and `ErrorText` both draw, with the mark's box one line tall and the words starting beside it in centred text. Layout only; colour and size are each component's |
| `FloorMark.svelte` | the floor arrow: an up arrow standing on a line, "from here up". It marks a Tones tile someone else holds (you can raise it further and come back down to it, never below), and the key's line that explains it. Colour is inherited (white on the tone fills) |
| `StarMark.svelte` | the main character's star: solid for the main character, an outline for the control that makes one. `★` means only this, and no player's shape is ever a star |
| `DieMark.svelte` | the die, in place of the 🎲 emoji; the Refresh heading's mark on the plan page, and the mark of a refresh line in the log (`LogMark` `roll`) |
| `NewDot.svelte` | the blue "new since you looked" dot: inline beside words, or `corner` on a door's label |
| `CornerMark.svelte` | the notification mark on a label's top-right corner: the red badge (`act`, needs you) or the blue dot (`new`). The one placement the chip, the tabs and the sub-tabs share |
| `subHeading.css` | the sub-heading: a small deep-gold label, 12px uppercase letter-spaced, that names one part of a screen or step ("The table", "Token pools"). The preparation step's track names and Refresh are 16px (`planPanel.css`), because they divide a long list. One recipe; a screen's one 18px heading is the table page's, and the Public Record's three tab headings (`RecordHeading`) are the documented exception |
| `choicePip.css` | the prologue choice pip: a tile in miniature (12 by 8, a piece's corner), deep gold while held and hollow once spent, with two homes (the status line ↔ the category header). Never round: a filled circle is a status dot |
| `cornerBadge.css` | corner count badge on a glyph that is itself a count of secrets |
| `jumpPulse.css` | the "you landed here" accent flash after the app scrolls the reader somewhere (chat jump). Carries its own reduced-motion guard |
| `marginaliaTile.css` | **the** marginalia tile (`.m-tile`): a game piece, with the warm border, the piece corner and the raised surface. Torn is a line through faint words with a red line; an empty slot is a dashed outline |
| `modalShell.css` | the sheet's scrim, close button and title, and the full-screen sheet variant; see [Recipes](recipes.md) |
| `rankStrip.css` | the Power / Knowledge / Esteem rank strip at the top of a retinue: a line above and a line below, no box (a box marks a thing you can touch) |
| `cardLines.css` | the lines inside an open asset card (a note, "+ Add a marginalia", a secret, the foot row): text, never boxes, 44px when pressed. Shared because the retinue hands the card some of its lines as snippets. A "+" held back for a reason (`.card-line.add.blocked`, the room kept on a card asset in the Prologue) is the disabled look with its reason always in view as the line's words: faint, `aria-disabled`, nothing to press |
| `statusText.css` | caption and error text (`.muted-text`, `.error-text`) and **the** status word (`.status-word`: small capitals in a colour, never a chip) |
| `trackCode.css` | the prologue ranking track as three letters (`POW`/`KNO`/`EST`, plus `ANY` for a peer's track and `ALL` for a slot with no asset), as plain small capitals with no box; `.take` is the take blue. **The** way a track reaches the screen in a tight slot. Read the letters from `choosing.ts`'s `trackCode()`, never a literal |
| `ChecklistRow.svelte` | **the** checklist/disclosure row: glyph · title+subtitle · state word · caret-or-arrow, with an optional body. A `tapRow.css` row, so no box. Used by the lobby's *While you wait* and the prologue's closing stage; `action` picks the affordance (see the caret rule in [Layout & interaction](../../STYLE_GUIDE.md#layout--interaction)); every live row carries a `glyph` (the demos in the styleguide route are the only glyphless ones) |
| `TableRoster.svelte` | who's at the table, as plain lines: the seat's shape, **You** for the current player, a clock on whoever the game waits on, an arrow when the row is tappable — and no role tags, see [**Roles are named, not worn**](../../STYLE_GUIDE.md#layout--interaction). Caller owns the heading, the count and per-row `trailing` content |
| `PushHelp.svelte` | what a player does where no button can turn notifications on (an iPhone without the app, blocked, a browser with no push), on the Profile and in the lobby's row: for an iPhone or a block, the steps (`StepList`); for a browser with no push, a notice and no list. Which lines a browser gets is `lib/notifications/push.ts`'s |
| `StepList.svelte` + `StepGlyph.svelte` | steps in the player's browser or phone as a numbered list, one tap a line, with the button's own icon where one is known and the names to look for in deep gold. `bulleted`, with a line under each, for places to check in no order (the test row's "No") |
| `InstallRow.svelte` | "Play on the app" with "Install", on the Profile and in the lobby's row: under "Turn on", or first and as the main button when blocked in Chrome on Android 13 or later. On Android Chrome, a tap with no prompt to open shows the steps in Chrome's menu under it. Where it stands is `lib/notifications/install.ts`'s |
| `ErrorText.svelte` | **the** way an error reaches the screen — see [**Errors**](../errors.md) |
| `HelpDisclosure.svelte` | **the** explainer row: the deep-gold "?" at the start, the title in main text, a caret, and the body below. A `ChecklistRow` with the help glyph. "What can happen?", the Prologue's help rows, the scene-setup help, and the Shake-Up intro are all this one component — see [**Local help**](local-help.md) |
| `PlayerChipPicture.svelte` | a picture of a player-row chip (shape and name, no marks), for Help's sentence that a retinue opens from the player's name. A span, not a control: no pointer, read as an image. The Prologue's help pictures the viewer's own seat; Help pictures its made-up "You" |
| `EyeMark.svelte` | the secret's eye: open for one you can read, struck for those hidden from you. The asset card's corner count and the peek share it |
| `InControl.svelte` | wraps a control's contents so an asset's name inside stays plain (see [**Inline text**](../inline-text.md)) |
| `PieceNumber.svelte` | one number on a game piece's numbered line: faint, the large figure that matters (orange, or white for a cost nobody is moving), or ringed. The difficulty piece and the Shake-Up's cost line both draw their figures with it |
| `CostLine.svelte` | the Shake-Up's cost line (a live round, a finished round, the spender's pay line): a 1px track, numbered stops, solid/dashed arrows, the spender's pips over each stop she'd pay and CAN'T AFFORD. All HTML positioned by `calc()`, so it follows the column. Its `data-*` attributes state what is drawn, and tests read them (`lineTestKit.ts`) |
| `TokenPips.svelte` | a row of token pips per player: full, held (gold ring), going (hollow), spent (faint), unknown (dotted: another player's unspent token while a round is sealed). The order never mixes; "You" on the screen player's own row |
| `doneButton.css` | the done button (`.action-btn.done-btn.active`): a green outline with green words and ✓, no fill. The Prologue's closing stage, the Shake-Up's picked reactor and the dice roll share it, including its `:hover`, which the primary button's hover rule would otherwise turn gold |
| `StandingsRecap.svelte` | how the table stands: the track board, Laws and Rumors as two › rows side by side, then a row per player (assets counted by type, a › to their retinue). Takes the board and the players as data and assumes nothing about the Prologue: the closing stage draws it under "I'm ready", the end screen draws it as "Final standings" |
| `components/table/*` | **the table page's frame** (a folder, not one piece): `TableTitleBar` (Home, the title, Help), `PlayerRow` (a shape and a name per player, with the clock, and the red badge on your own chip while an asset is at risk), `ConnectionNotice` (the strip that says the live connection is down; drawn at the very top of the screen by `+layout.svelte`, not inside the page), `ShellColumn` (a pane's column, which sheets cover), `PaneTabs` and `RecordTabs` (the tab bar and the Events / Laws / Rumors chips), `PaneName` and `PaneMarks` (a column's name and the corner mark it shares with its tab: the red badge on Play, the blue dot on Chat and Public Record), and `TonesSheet`. Which panes show, which tabs and which marks are pure functions in `panes.ts` |
| `LogMark.svelte`† | the house SVG marks (13 chat-log families + `chat`, `clock`, `war`, `written`); also the ranking mark on the Public Record, the mobile chat bar's icon, and the closing stage's at-risk row — see [**Log marks**](log-marks.md). The newer marks have a component of their own that adds the size, colour rule and label |

† `LogMark.svelte` lives in `components/`, not `shared/` — the name
undersells it, since it is reused outside the chat feed.

Plus `plans/shared/` (Buffet, DifficultyPiece (the RANK and DIFFICULTY lines every plan that rolls shows, with the ring and bracket when something moves the difficulty; its player chip is `shared/RankChip.svelte`, the one way to show a player's rank, and the target pickers are `plans/DifficultyList.svelte`: the whole row a button, the chosen row opens to the piece), NoRoll (where the piece would be on a preparation form that never rolls), EndsNote: the one sentence under a submit
that ends a plan or sub-flow; show it only in states where it is true, and CompleteButton: the
press that completes a plan, with its busy label and error line, so every Complete reads and
fails the same way) for plan flows and
`HelpContent` for the ?-panel help.
