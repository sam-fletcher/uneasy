# Inline text

Three kinds of text sit inside other text, and each has **one component that owns its look**:
a player's name (`PlayerName`), an asset or peer's name (`AssetName`) and a player's own words
(`Quote`), all in `lib/components/shared/` with their look in `inlineText.css`. CSS lets the
innermost element's own style win, so a name keeps its colour inside a deep-gold heading with no
extra rule. A panel never writes one by hand: `shared/inlineText.test.ts` fails a hand-written
`<em>`, an inline `style:color` from a player colour, and a second definition of the classes.
The log is the same table: `renderLogBody` emits the components' classes (`.player-name`,
`.asset-name`), so there is one look to change. `/dev/styleguide` shows each row below.

**Components.**

- `<PlayerName player={p} />` or `<PlayerName {players} id={id} />`: the name in the player's
  colour (`playerColor`). `label` adds the player's shape first (the same `PlayerShape` as
  everywhere), for a name that stands alone as a label. `fixed` is for a player chip. Passing
  nobody, as `<PlayerName player={null} name="Unknown" />`, draws the unknown-player grey, upright,
  with no shape, even as a label. `<PlayerNames {players} ids={…} />` is a comma-joined list.
  A labelled name sits on the baseline of the words around it (a "Waiting on" line, a byline's
  label): its box lines up by the name's text, and the shape centres on that text. The shape sits
  4px (`--space-1`) from the name, and a waiting clock sits 4px after it, so the pair reads as one
  unit (owner ruling, 2026-12-11, "Tighter names"). A caller keeps that gap wherever it groups a
  shape with a name by hand too.
- `<AssetName name={…} />` or `<AssetName {assets} id={…} />`: italic, in the colour of the text
  around it. Covers peers.
- `<Quote text={…} />`: curly marks, upright, never parsed for names or assets.

**The exceptions table.** The default is in the first row; the others say what overrides it.

| Where the text sits | A player's name | An asset or peer's name |
|---|---|---|
| Sentence, finished line, heading, sheet title | In their colour, no shape: the words around it say who it is | Italic, in the text's colour |
| Standing alone as a label (byline, who-line, chip, player row) | In their colour, shape first (`label`) | Italic, in the text's colour |
| Warning or notice, faint text | Keeps its colour: who is at risk matters most. The warning's colour stays on its own words | Italic, in the text's colour |
| Inside the filled main button | The button's dark ink (a player colour fails contrast on gold) | Italic, the button's ink |
| Inside a choice chip | The chip's colour, whatever state it is in | Italic, the chip's colour |
| Alone on its own line in a choice card (a target player's row, Make Demands' "Row 6" line) | In their colour, shape first (`label fixed`; owner, 2026-12-31) | n/a |
| Inside a player chip (`PlayerChips`) | Keeps the player's colour: the chip is the player, and its border shows the pick | n/a |
| Inside a greyed-out control (a disabled button, or a chip that can't be picked: `.unavailable`) | Faint, with everything else in it, a player chip's shape included | Faint |
| Read-only mirror of someone else's step (its chips are `disabled` for the browser, but not `.unavailable`) | As above for where it sits, under the copy's fade (below): a player chip's name and shape keep their hue | As above |
| Your own name | In your colour like anyone's, except where it states a fact: there it reads "you" or "your" in the plain text colour (below). "Your move" keeps its bright gold | n/a |
| A set piece's peers (`<AssetName setPiece>`) | n/a | Italic, deep gold, 18px: it takes a colour of its own, because the game is staging the moment two named pieces meet |
| A line inside a Prologue claim in the chat | In their colour | Italic. Gold if the tile gave the asset, take blue if it was taken, otherwise the text's colour |
| An asset's own card or sheet title | n/a | Upright: the card is the thing, not a mention of it. A peek's title is in `--font-display`, centred between its marks |
| An `<input>` value or `<option>` text | Plain: phone browsers don't reliably style them | Plain |
| A player's own words (quote, law, rumor, decree, scene text, chat) | Never parsed: stays plain | Never parsed: stays plain, nothing italic. In chat, a name the player picked from the list is a token, not parsed text: it is drawn (italic, with its card) |
| A hidden source, or a player you can't find | `--player-unknown`, upright, no shape | n/a |

Inside a control the control's text colour wins, **by inheritance, not by props**: `inlineText.css`
sets `color: inherit` on a name inside `.action-btn`, and inside `.chip` or `.option-card` unless it is `.fixed`, so
no caller passes anything down for a name among words. The faint rule for a chip that can't be picked is keyed on the
`.unavailable` class (`PlayerChips` sets it from `isDisabled`), never on bare `:disabled`, which a
read-only mirror's chips also have. A chip lays its children out as flex items with a gap, so a label that mixes words, a name and an asset goes in one `<span>`, or each piece gets the gap. Neither a name nor an asset shows a player colour on a selection:
a pick is the control's own bright gold, never a player's colour.

**A fact's name reads "you" to the player it names** (design principle 10, owner, 2026-12-19). In a step, a
sentence that says whose something is names the player: `<PlayerName {players} id={id} reader />`, which reads
"you" on that player's own screen, `possessive` ("ravi's" or "your") and `start` (a capital) as the sentence
needs. "You" is a plain word, in the text's colour and never the player's own
([Colour](../decisions/screen-anatomy/colour.md)).

- **The reader is the player the screen is drawn as, and nobody in a watcher's copy** (`useReader`,
  `screenPlayerContext.ts`; owner, 2026-12-24). In a copy every fact draws the name, for every watcher, the named
  player included, while an instruction keeps the actor's words, "you" included. A part of the viewer's own drawn
  below a copy is wrapped in `AsPlayer`, so it says "you" again. With no plan root above it, the name is drawn
  plain. A "you" that a component picks by hand (a verb that changes with the name, a label built in a string)
  asks the same reader, never the screen player (`readerOf(ctx)` outside a component).
- **A "you" typed into a sentence follows the same rule** (owner, 2026-12-24): where it says whose something is, or
  what the acting player has, lacks, gains, loses or ranks, a copy draws the name. A label over their cards that says
  whose they are is such a fact, even where they pick from them ("ravi's peer"), while a label on what they
  write or call ("Your message", "Your call"), or one that tells them what to do ("Leverage one of your assets"),
  keeps "you".
- **It is opt-in.** Records, finished lines, chips, the who-line, chat and the log never pass it.
- **Write the sentence so no verb changes with the name**: "ravi insists you take a Mar", "None of your assets
  can bear the secret", never "you has" or "you takes". A name whose verb would change stays plain.
- **In a string**, `<SlotText reader>` does the same for `{p12}` and named slots, with `{preparer's}` for the
  possessive and a capital (`{Preparer}`) at a sentence start; `plainSlots` with `readerID: useReader()()`
  gives the matching `aria-label`.

**A name that opens its peek** (DECISIONS "Asset peeks", owner, 2026-12-11). An asset's name in
text can be pressed to read its card without leaving the screen, and typed text stays where it is.
`AssetName` does this itself when it is given the asset's `id`; a name alone never presses, because
names are not unique.

A **log line** is an HTML string, so its names get their ids another way: a server line marks a name
with `assetMark(id, name)` (0 for a name with no asset yet), the post carries the ids in
`system_data.asset_refs` with the body unchanged, `renderLogBody` draws the same span, and the feed's
`logPeek` action handles it. Lines written before the ids stay plain.

- **It looks pressable**: a dotted underline in the text's own colour at half strength
  (not the faint text colour, which the ruling turned down:
  [Asset peeks](../decisions/screen-anatomy/asset-peeks.md)). The line goes solid
  under a mouse, and the name lifts onto the raised surface while pressed or while its card is open
  (`.asset-press` in `inlineText.css`). On a sheet, which is already raised, it takes the
  raised-twice fill (the sheet sets `--asset-lift`).
- **Its hit area is the words.** It is an exception to the 44px tap minimum, as the "?" marks and
  the "Laws, rumors and tones" link below are: padding would
  cover the lines above and below.
- **Inside a control it stays plain**, and the press belongs to the control. `Chip`, `OptionCard` and
  a chat span's header say so for everything they hold; a raw `<button>` or `<label>` passes
  `inControl`, or wraps what goes in it in `<InControl>`. A test reads each file's raw `button`,
  `label`, `summary` and `a` tags and fails a name with an id, a `SlotText` or `MentionedText` with
  assets, or any `{@render}` inside one that doesn't say so. It cannot see into a child component, or
  a row made clickable some other way (`role="button"` on a `div`): those are yours to mark. A field
  whose question names an asset is therefore not a `<label>`: the question is a span, tied to the box
  with `aria-labelledby`.
- **A set piece's peers stay plain.**
- **The card** (`peek/PeekCard`, placed by `peek/PeekLayer`) is read-only for everyone: the retinue
  card's title line, the notes run on as numbered senses, and one line per secret you can read. It
  sits below its name, or above where there is more room, scrolls under a fixed title when the screen
  is short, and closes on Escape, Back, a press outside, a second press on the name, or when the name
  scrolls away. Every surface that can hold a name and covers the page renders its own `PeekLayer`,
  so the card stays inside it: `RetinueSheet` does it for every sheet, and a dialog built on
  `modalShell.css` alone must do it itself.

**The "Laws, rumors and tones" link** (DECISIONS "Laws, rumors and tones while writing", owner,
2026-12-12) goes under every field that states a new fact later play has to keep to: a law or
treaty, a rumor, a marginalia, a Seek Answers truth or answer (what the preparer learned before the
roll included), Spread Propaganda's changes to society, a scene's situation (the scene from the past
that Chronicle Histories sets included). Not a name, a secret, a question, chat, any other roll's
narration or a scene's record line. `RecordField` places it.

- **It reads as a pressable name** (the same underline and states), in `--color-text-secondary` at
  `--text-label`, upright, since italic means an asset.
- **Under its field at the right,** sharing the hint's line. It moves left (`left`) when at the right
  it would sit beside or directly above another control or another line of small text; where a
  control runs the whole width below, it stays right.
- **Its tap box hangs down from the words,** 24px tall, taking no room and covering no other control.
- **It opens `peek/RecordCard`** in the same `PeekLayer`, placed and closed as an asset's card is, one
  peek at a time across both. Reading it marks nothing as seen.

**A demand's hand** (DECISIONS "A demand on someone else's plan", owner, 2026-12-19): the red hand beside
a pick that gives the preparer an asset a "keep assets" winner now receives, and the hand in front of the
who-line's "demanded from" words, open `peek/DemandCard` in the same `PeekLayer`, placed and closed as an
asset's card is, one peek at a time across all of them. The card is "sol's demand" and the four rows of the
open finished line (`demand/DemandRows`, one component for both) and no sentence; it reads the table's
plans live (`PeekData.plans`), so it closes when the plan or its demand is gone, and with the step its hand
was in. The hand is `shared/DemandHandButton` (`data-demand-peek`, `data-reads`, so a watcher's copy opens
it too); its accessible name is "About sol's demand", the Make Demands winner's, never the keeper's.

**A track's heading on the Rankings sheet** (DECISIONS "Concepts where they're met", owner,
2026-12-14): POWER, KNOWLEDGE and ESTEEM over the board's columns press, and open `peek/TrackCard`,
the four plans that track's rank governs, in the plan sheet's order. Only the sheet's board asks for
it (`TrackBoard`'s `plansPeek`); the Prologue's screens and the end screen keep plain labels.

- **It reads as a pressable name** (`.track-link`: the same underline and states), in deep gold,
  the colour of a heading's words, where the plain label is faint: faint dots under faint capitals
  were hard to see.
- **The card is drawn to its contents and opens above** the heading, so the board stays in view
  (`placePeek`'s `prefer` and `width`). It falls back to below only when above has no room.
- **Its tap box is the column's width and the full 44px tall:** 32px up from the heading's hairline
  into the blank space over the board (it stops just short of the Now/After chips) and 12px down
  over the top of the rank-1 row, stacked above it, whose pieces are not controls. It covers no
  other control and grows nothing.

**A plan's name in Help's Plans tab** (DECISIONS "Plan summaries", 2026-12-15): the twelve names
press, and open `peek/PlanCard`, that plan's short summary (`lib/plans/planSummaries.ts`), placed and
closed as an asset's card is. It needs no table data, so it works on the landing page too.

- **It reads as a pressable name** (`.plan-link`: the same underline and states), in the grid's
  main text colour. It is one box, not an inline run, so the raised fill of an open two-line name
  covers it whole.
- **Its tap box is the whole grid cell** and half of each gap around it, drawn by `::after`, so no
  two names' boxes overlap. The cell has no 48px floor; the grid's 12px row gap is what brings a
  one-line row's box to 46.5px at 375px.

A track's heading and a plan's name are both elements of their own, so both get their behaviour from
`usePeekAnchor` (`lib/peek/peekAnchor.svelte.ts`); a new one of that kind uses it too.

**A quote in the action log.** The log body is server-written markup (`**asset**`, `@@id|name@@`), so a
player's quoted words are fenced with two invisible characters, and `renderLogBody` shows what lies
between the fences exactly as typed. `curlyQuote` in `handler/log_quotes.go` writes the curly marks and
the fences together, and strips both fence characters from the player's text, so nothing typed can end
the span early (skipping text between the curly marks would not do: a phone keyboard types “ and ”).
Any new log line that quotes a player's words uses `curlyQuote`, never a hand-made pair of marks.
The words keep the line breaks the player typed, as chat does: `renderLogBody` wraps them in `.log-quote`,
which is `white-space: pre-wrap`, and only them, so the app's own log text still wraps as before. One
newline at the very end is trimmed, so no stray line falls before the closing mark.

**Your own words.** A peer's name in in-character chat is italic in its owner's full colour (see
["Player colours"](colour.md#player-colours)). Quoted text keeps its curly marks and is never italic.

**Round 6 builds on this.** The step heading's who-line colours names, the set piece's peers take
their deep gold and a quote's label sits over centred text: see ["Play steps"](components/play-steps.md).

**A name inside a string.** A component can't go inside a string, so wording that names a player or
an asset takes one of three shapes, never a plain name: a **snippet** where the string was a prop
(`OptionCard`'s `title`, `description` and `reason`, `FormField` and `CardPicker`'s `label`,
`CardPicker`'s `emptyMessage`, `EndsNote`'s children); the **ids** passed down so the component draws
the name (`CardPicker`'s `showOwner`, `DelayThresholdNote`, `SimultaneousRevealInput`'s `players`,
`WarNameText`); or a **slot** in wording that is built away from the markup in a `.ts` file
(`{target}`, `{host}`, `{p12}` for a player, `{a7}` for an asset, which comes out italic), drawn by
`<SlotText>` (`lib/slotText.ts`; the War join choices, the difficulty reasons, the roll's headline and
Spread Rumors' option lines use it). An `aria-label` stays a plain string, since assistive tech reads
text, not colour; build it with `playerName()`, or `plainSlots()` from a slot text. In a **chip**, wrap a
label that mixes words and a name in one `<span>`, as "Inline text" says.
