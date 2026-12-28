# Recipes

The [shared pieces](README.md), as one list of rules. The files' header comments say
more; `/dev/styleguide` shows every state.

- **Buttons** (`actionButton.css`, `doneButton.css`). Six looks, and every square
  button is one of them. **Filled is the step's next move; an outline is anything
  else you can press**, except an action the app advises against, which is quiet.
  The ruling, with what lost: [The square
  buttons](../../decisions/screen-anatomy/the-square-buttons.md).
  1. **Main**: a deep-gold fill with dark ink. One per step, the only filled button.
  2. **Secondary**: no fill, a 1px deep-gold border (`--color-accent`), deep-gold
     words (`--color-text-gold`). Pass, Skip vote,
     Cancel, Edit. Hover lightens the border to `--color-accent-hover`. It must not
     look like a field or an option card (raised fill, grey border): a gold outline
     means a button and nothing else.
  3. **Greyed out**: a button that can't be pressed yet. Raised-twice surface,
     faint text, no border, never an opacity of its own (a watcher's copy is faded as a whole, below). That is how Send reads before there is
     text, and Join before there is a code. A watcher's copy draws its buttons as the actor sees them, so a
     button is greyed out in a copy only if it is on the actor's own screen. Use `aria-disabled="true"` where
     a tap should say why.
  4. **Done**: done, but you can still change it. `.done-btn.active` on an
     `.action-btn`: no fill, a 1px `--color-success` border, the words and the ✓
     in the same green, written "Ready ✓ (tap to undo)" (or what a tap does).
     Gold outline is a way out; green outline is changing what you've done.
  5. **Submitted** (`.action-btn.submitted`): greyed out with a green tick. Done
     for good, nothing to change.
  6. **Quiet** (`.action-btn.quiet`): secondary-grey underlined words, no box, only
     for an action the app advises against. The one case is Profile's "Turn off
     both on this device". Its words start at the column's edge; greyed out it is
     faint words, still with no box.

  A button with no variant is a bug: the browser draws its own light-grey one.
  44px tall at least; the corner is `--radius-control`. The "?" help marks are
  the only smaller buttons (see **Help marks** below, and the touch target in the
  [style guide](../../STYLE_GUIDE.md)).
- **Chips** (`chip.css`, `Chip.svelte`). A chip is a control, so it has a neutral
  border and a raised fill; something that can't be pressed (a status, a label)
  must not be drawn in that shape. The one exception is `PlayerChipPicture`, Help's
  picture of a player-row chip: it shows the control it points at, as Help's other
  examples are the app's own components drawn inert (owner, 2026-12-12). **Selected is a 2px bright gold border and
  bright gold text, with no fill**, and stays that way on hover. The second
  pixel is an inset shadow, so choosing a chip never moves or resizes it. A
  chosen chip that is locked keeps its gold border and takes faint text. A
  choice wears no meaning colour and no player colour. Use `kind="tab"` for a
  chip standing in for a tab (it sets `aria-current` instead of
  `aria-pressed`).
- **Someone else's pick is grey** (`chip.css`, `Chip.svelte` `theirs`; the same look on
  `optionCard.css`, `AssetCardSelectable.svelte`). The twelve plan rows have no pick of their own to grey: opening a row is the pick, with no tick and no frame, so only the picks inside an open form are theirs).
  A pick the viewer didn't make has the selected recipe's 2px border and inset pixel, or the
  card's frame and tick, in `--color-theirs` (the secondary shade, a token of its own from when a
  watcher's copy pushed `--color-text-secondary` down to faint), never bright gold. **The test: if the
  viewer didn't make this pick, it doesn't wear bright gold.** You see one in a watcher's view
  of the focus player's form, or a draft someone else owns. Pass `theirs` with `selected`; the
  element then carries no `selected` class, so nothing that means "you picked this" can match
  it. It is not faint: the words still say what was picked. A theirs chip's label is secondary text, not the faint text of a locked chip (an open owner question: docs/work/questions/theirs-pick-typed-text.md). A typed answer (a scene's place or
  time) wears the selected border once it holds text, and a watcher's copy of it wears this one.
  Ruled by the owner on 2026-11-29.
- **Option cards** (`optionCard.css`, `OptionCard.svelte`). A chip is a few words; an option
  with a sentence under its title (a make or mar option, a demand to draft, a plan to aim
  at, a stake to play) is a card. It has the neutral control border and a raised fill, and
  **selected is the 2px bright gold border with no fill, plus a tick at the end of the row**,
  the second pixel an inset shadow so picking never moves it. A card wears no meaning colour.
  **Locked** (native `disabled`, or `aria-disabled` where a tap should say why; the look
  follows the attribute) is a hairline border and faint words, never opacity, and it says why
  in words **under the sentence**, not at the edge of the row. A locked card wins over a pick: a hairline, and the tick stays. The one exception is a pick someone else made, which is theirs even on a disabled card (a watcher's copy is always disabled). Theirs overrides the locked frame and the faint words, and keeps the grey frame, so a watcher still sees what was picked.
  The props are the parts: a `badge` (a signed level, "+1"), a `title`, a `description`, a
  `reason`, and an `aside` for what rides at the end of the row (the duel's die on a stake).
  **A card in a half-width column drops the tick** (`tick={false}`): the 2px bright gold
  border alone marks the pick, because the name needs the width. The test: drop it only when
  the card shares its row with another column. Full-width cards keep border and tick.
  Hover lightens the border and focus draws the bright gold ring, as on a chip.
  `.option-list` is the column they sit in.
- **Checkboxes** (`checkbox.css`, `Checkbox.svelte`). There are **no plain browser checkboxes** in
  the app: every tick-box is the one the asset cards draw, and `shared/checkboxGuard.test.ts`
  fails on a native `<input type="checkbox">` or `type="radio"` anywhere else. The box is 24px
  everywhere, the marginalia rows of an open asset card included (the card sets no size of its
  own), with the neutral control border, the raised-twice fill and the control corner; **ticked is the
  2px bright gold border with no fill, plus the success tick** from `ToneMark`. The row is the
  control: the box, the words beside it and, under the words, an explanation in secondary text,
  as a tap row (44px at least; tapping anywhere ticks it). **Say what ticking does in words on
  the screen**, in the `description`; a `title` can't be read on a phone. **Locked** is a
  hairline border and faint words, never opacity, and the `reason` it is locked shows in words
  under the explanation, only while it is. A ticked box that is then locked keeps its gold
  border. Under the drawn box is a real `<input type="checkbox">`, hidden but focusable, so
  `bind:checked`, Space and screen readers work; the card draws the same box on a
  `<span role="checkbox">` named by the card, laid over its header row beside the header button
  (never inside it), and shares only the look (`.check-box`). Which control:
  - a **checkbox** for a yes-or-no that is sent with the rest of a form (nothing happens until
    the step's button is pressed): "Surrender after this payment", "Keep it secret for now";
  - a **switch** for a setting that acts the moment it is flipped, with no button after it: the
    chat's "Hide edits" (`role="switch"`, the one input the guard lists as an exception);
  - a **chip** for choosing among a few words (Aid or Interfere), where choosing one means not
    choosing the others.
- **The step's button row** (`.step-actions`, in `actionButton.css`). A step's main button
  with the way out beside it. The main button takes twice the room and the other sits next to
  it when there is room, so a phone column has "Confirm / Cancel" on one line, and a long label
  wraps inside its button while both stretch to the row's height. Put one main and one
  secondary in it; a lone main button needs no row. **`.step-actions.stacking`** is for labels
  that are sentences ("Leverage none — let the roll fail"): each button asks for 12rem, so the
  two stack full width in a phone column and sit side by side in a wider one.
- **In Play, a button that makes or declines a move is centred, together with any button beside
  it** (owner, 2026-12-12, amended 2026-12-24; DECISIONS, "A Play step's final main button is
  centred", has the test and the reasons). What else is on the screen never changes that, so a
  button's place can't jump when another player moves. `.play-steps` is the Play pane's one
  container (`routes/table/[id]`), and `actionButton.css` centres every `.action-btn` inside it, so
  a step's markup asks for nothing:
  - **the test** is whether pressing it makes a move, or declines one. A button that makes no move
    says `.not-a-move` and keeps its place: one that only works inside a piece of the step (a
    stepper's − and +, a reroll, "Send someone else", "Save name" beside its field) or one that
    leaves the game as it is ("Try again" after a failed load, "Open Retinue", "Enable
    notifications", "Invite friends" on its own);
  - **two buttons side by side** go in a row: `.form-actions` (each at its own width, centred as a
    group, and each line centred when they wrap) or `.step-actions` (which they fill). A row is
    what keeps them together: two bare sibling buttons each take a line of their own;
  - **the line under a button stays at the left** (what pressing it ends, "1 of 3 ready", the
    lobby's join code, a refusal);
  - it centres with auto side margins, which is why a full-width button there sets
    `width: 100%`, never `align-self: stretch`. In a plain block (not flex or grid) a button is
    inline, where auto margins do nothing: put it in a flex column or a row.

  The sheets are not Play steps and keep their buttons where they are (most are drawn on `<body>`;
  the claim sheet is `.modal-sheet`). A centred button can reach under the "Laws, rumors and tones"
  link of the field above, at either end (see [**Inline text**](../inline-text.md)).
- **Tappable rows** (`tapRow.css`, `ChecklistRow.svelte`, `RowMark.svelte`). A 44px
  line with a hairline under it and a caret or an arrow at the end. There is no
  border or fill: the end mark is the only sign the row can be pressed. Hover
  lifts the row to the raised surface; focus draws the ring inside it.
- **Status words** (`.status-word` in `statusText.css`). Small capitals in a
  colour: "Resolving", "Set aside", "Make", "Mar", a checklist state. Plain
  secondary text for a state; a meaning colour only for a result, always beside
  its word. Never a border or a fill.
- **Game pieces** (`AssetCardSelectable.svelte`, `marginaliaTile.css`). An asset is drawn by **one card
  everywhere** (the pickers, scene setup, the dice roll, and your retinue): the warm piece border, the
  piece corner, the raised surface. It is **shut to one row**: the type glyph, then the name (it wraps,
  never cut off), then at the right the filled star (main character), the orange die (leveraged), the
  eyes (secrets you can read, then hidden ones), the note mark with the count of intact notes, and the
  caret. The type is the glyph alone, never a word; **"Leveraged" is the die alone**, labelled for
  screen readers (a recorded departure from "status is words": the die is the game's own leverage
  mark); "Destroyed" stays a red word under the name because it has no mark. It opens to its notes,
  and in the retinue to its secrets and a foot row, drawn as lines, never boxes (`cardLines.css`).
  **Selected** is the 2px bright gold border with no fill, plus a tick in the card's checkbox (the
  success tone's tick from `ToneMark`); the second pixel is an inset shadow, so picking never moves the
  card. Whose a card is shows as the owner's **shape** before the glyph (the retinue draws it once, by
  its title), never as a coloured edge; gold alone says "picked". The dice roll's die toggle (a chip) is drawn the same way, beside the header button and never inside it, and named by its card. A card that can't be picked drops to
  the neutral hairline and faint text; nothing fades with opacity, which would take words under the
  contrast floor. The **at-risk** count and caret go red on your own cards only, in the retinue and in every picker
  (see the [Colour section](../colour.md)), and the retinue says it in words as a danger notice. A marginalia tile (`.m-tile`) is a piece too; the retinue no longer
  draws them (the Shake-Up's note tile does). See the "Game pieces" section of `/dev/styleguide`.
- **Notices** (`Notice.svelte`). A mark and coloured text, like a log line. A
  notice inside the game sits inside a step, so it is a group and gets no box or
  tint. Pass a house mark of the noun as `mark` when one fits better than the
  tone's default. `shared/markRow.css` lays the mark out beside the words, for
  `ErrorText` too, and starts the words beside the mark even in centred text. The two strips about the app, not the game, are the exception:
  they stand on the raised grey (`--color-surface`), at the very top of the screen,
  in `+layout.svelte`. The **connection warning** (`table/ConnectionNotice.svelte`)
  comes first: a warning `Notice` with a "Try now" button, shown while the table's
  live connection is down. "Try now" is always live (no "Trying…" state). The
  **update banner** (`UpdateBanner.svelte`) is under it. A 1px `--color-border`
  line separates the two and closes the last. Why they sit and look so: [The shell
  and the unread dots](../../decisions/screen-anatomy/the-shell-and-the-unread-dots.md).
- **Sheets** (`RetinueSheet.svelte`, `modalShell.css`). A raised surface, rounded
  on its top corners, with a scrim and a soft shadow: the layer that floats
  above the panes, so it casts a shadow (the only other thing that does is the small
  asset peek). A 44px close button,
  a deep gold `.sheet-title` first in the body, and no border. A control that
  has to read as raised again inside it takes the raised-twice fill. Sheets
  never nest, with one exception: Help (and the feedback form it leads to)
  opens over another sheet from a small "?" mark inside it (`HelpMark`), so a
  sheet is never more than two deep. Help sits on the top layer (`above`), over
  the same column as the sheet under it; one Escape or one Back closes only
  Help, and what lies under it stays as it was. The roll's sheet is the one `tall`
  sheet: as tall as a sheet may be from the start, with a fixed `foot` for its button and
  answer, and its own backdrop and Escape: while the dice fall a tap on the backdrop does nothing,
  and Escape skips them before it closes.
- **Help marks** (`HelpMark.svelte`). A small "?" beside an idea that opens Help
  at the tab that explains it: the house `HelpGlyph` at 16px in deep gold, with
  an `aria-label` naming the topic ("Help: assets"). Its tap box fills the space
  between its neighbours, never under 44px wide or 24px tall, covering no other
  control, the glyph centred in it and standing 18px from the words, about where the demand's hand's glyph stands
  (the smallest box starts one gap after them; a wider one is centred on the same place, and a row
  adds no gap of its own): 44×44 where the row has room (the choosing
  screen's line, a retinue's title, the Rankings sheet's title), 56×28 and 56×24 where it sits between two controls (the
  asset form's marginalia label, an open card's MARGINALIA heading). The box hangs
  out of the row, so adding a mark never changes a row's height. Eight places have
  one: "Claim one tile from any category." (Rankings), the Rankings sheet's title in
  every phase (Rankings), the asset form's marginalia
  label whatever its words (Assets), an open retinue card's MARGINALIA
  heading (Assets, with the count "1/4" beside it), your own retinue's title (Assets; another player's has none, where it would push their presence onto a second line), and the headings of the Public Record's three tabs, "Events", "Laws" and "Rumors" (`RecordHeading`, 44×44, all three opening Help at its Public Record tab: the owner's choice, 2026-12-15; the words are in one place, as every other small "?" beside a heading opens Help).
- **The demand's hand** (`DemandHandButton`) follows the same tap-box rule as a help mark (never under 44px
  wide, 24px tall, covering no other control, never growing its row): 44×44 beside a pick, and a 44×24 box
  from the glyph's left edge and top at the who-line. It opens a peek card, not Help.
- **Marks** (`PlayerShape`, `ClockMark`, `BarbuteMark`, `DieMark`, `NewDot`,
  `CornerMark`). One component each, so a mark is drawn once. The clock, barbute
  and die are `LogMark` families that the component wraps. The new dot means "new
  since you looked" everywhere, and is blue (`--color-highlight`), the colour of
  Mail's unread dot; it is deliberately not gold, which says whose something is
  (bright gold means you). Its counterpart, the red badge, means "needs you" (see
  ["Marks: a red badge for what needs you"](player-row.md)). Both lay themselves on a label's
  top-right corner through `CornerMark`.
- **Focus** is always `outline: 2px solid var(--color-you)`, offset from the
  edge (inside it for a row).
