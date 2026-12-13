# Style guide

The living reference for Uneasy's visual language. Decision history lives
in `adr/009-design-tokens.md` (colour architecture) and the git log; this
file is what you consult while building.

Every screen is on the tokens below, and guard tests hold it there: a colour
literal outside `app.css`, or a font size, gap or radius that is not a token,
fails the unit suite.

**To see what exists, open `/dev/styleguide`.** It renders every token and every
shared piece below in each state, from the real components, with each value read
from the browser, so it can't drift from the app. See "The styleguide" under
Shared components.

## Tokens at a glance

| what | tokens | where it's guarded |
|---|---|---|
| colour | `--color-*` aliases of `--<family>-<step>` primitives | `designTokens.test.ts`: a colour literal anywhere but `app.css` fails |
| font size | `--text-label`, `-small`, `-body`, `-heading`, `-title` | `scaleTokens.test.ts` |
| padding, margin, gap | `--space-1` … `--space-6` | `scaleTokens.test.ts` |
| corner radius | `--radius-piece`, `-control`, `-chip`, `-sheet`, `-dot` | `scaleTokens.test.ts` |
| widths, heights, breakpoints | `--layout-*` and see **Layout widths** below | `layoutTokens.test.ts` |
| touch target | `--size-tap` (44px): the smallest a pressable thing may be. The exceptions are an asset's name in text and the "Laws, rumors and tones" link (see **Inline text**), and the "?" marks (see **Help marks**) | `tapTarget.test.ts`, for the shared recipes |

A token's name describes its job rather than its pixels, so tuning a value
means editing `app.css` and nothing else.

## Colour

Two tiers, both defined in [frontend/src/app.css](../frontend/src/app.css):

1. **Primitives** — `--<family>-<step>` ramps (`--gold-400`, `--red-500`).
   Families: `neutral`, `parchment`, `gold`, `orange`, `red`, `green` and
   `blue`. Steps run 50 (lightest) → 950 (darkest), with in-between steps such
   as `neutral-875` where the palette needed one. Only the steps something
   uses are defined (`neutral-400` stays because `--player-unknown` repeats it); adding
   a step is a palette decision. Primitives are the **only** place hex literals may
   appear, app-wide.
2. **Semantics** — `--color-*` aliases of primitives. Components reference
   these wherever a role fits; go straight to a primitive only for a true
   one-off with no role.

### Surfaces

Three levels, one for each depth a box can reach (boxes nest at most two
deep). Neighbouring levels are deliberately far enough apart to tell apart on
a phone in daylight.

| job | token | for |
|---|---|---|
| **page** | `--color-bg` | the panes themselves |
| **raised** | `--color-surface` | game pieces, chips and sheets |
| **raised twice** | `--color-surface-2` | a control standing on a raised thing (an input inside a sheet, say) |

The names predate the ladder; they were kept so no component had to change
when the values did. The page is a dark neutral grey rather than black, since
light type on pure black looks smeared while a phone scrolls. Fills stay
neutral: the warmth in the palette comes from the text, the golds and the
borders of game pieces. And a fill says something about a *control* (its
state), never about how important a region of the screen is.

### Text

Three parchment shades. **Faint is the dimmest any text gets**, and no text
uses a cool grey.

| job | token | on page | on raised | on raised twice |
|---|---|---|---|---|
| main | `--color-text` | 13.7:1 | 12.2:1 | 10.7:1 |
| secondary: secondary lines, log lines, tab labels | `--color-text-secondary` | 9.1:1 | 8.1:1 | 7.1:1 |
| faint: timestamps, captions | `--color-text-faint` | 5.9:1 | 5.2:1 | 4.6:1 |
| deep gold as text: a step's heading, a sub-heading, a field label | `--color-text-gold` | 7.8:1 | 6.9:1 | 6.1:1 |
| someone else's pick: its frame, tick and chip words | `--color-theirs` | 9.1:1 | 8.1:1 | 7.1:1 |

The last two are aliases of values above (`--color-text-gold` is deep gold, `--color-theirs` is the
secondary shade), kept as tokens of their own from when a watcher's copy pushed the text shades down;
the copy is now muted by one filter instead (see "A watcher's copy" below).

WCAG asks for 4.5:1 on small text, and faint clears it on all three grounds,
so faint text may sit anywhere. **The one exception is a watcher's copy**, which is
muted by a filter and an opacity and so takes faint text to about 4.2:1 on the page and
3.9:1 on a card (see "A watcher's copy" below). It was picked to stay at least ΔE 6 from every
other shade in the palette, so it never reads as a near-duplicate of one.

Lines that used to be told apart by shade alone are now told apart by size
and wording.

#### A watcher's copy

A player the game isn't waiting on sees a copy of the first waiting player's screen
(`DECISIONS` "Several players acting", round 16, 2026-12-01; looked again at on 2026-12-08, "Watching
and handing off"). It keeps **the actor's own colours and is muted as a whole**: one
`filter: grayscale(var(--watching-grayscale))` (.3) and one `opacity: var(--watching-opacity)` (.8),
both tokens in `app.css`, so one look says "not your move" before a word is read. It is built
**once**, as a switch on the open step's container, never by restyling each panel:

```html
<div data-watching={heading.watching}> …the open step… </div>   <!-- app.css -->
```

Nothing inside restyles itself and no colour is re-pointed. The words keep the actor's shades,
gold headings included; meaning colours (Make/Mar, won/lost, the difficulty figure, at-risk red, a
notice's words) keep their meaning and are muted with the rest, with no rule of their own; player
names and shapes keep their hue (70% of it) and their lightness, which is what colour-blind
players tell players apart by. A typed answer is a word like any other. The two numbers are the
levers if the look is tuned later.

**The accepted cost:** at 80% opacity the faintest text sits at about 4.2:1 on the page and 3.9:1 on
a card, under the usual 4.5 floor ("Three text shades"); main (9.2) and secondary (6.2) stay well
clear. The owner took it for an inactive screen. Don't "fix" it by re-pointing faint text.

- **Which boxes fade: the topmost ones that hold nothing of the viewer's own.** `[data-watching]` is
  `display: contents`, on which a filter does nothing, so the fade goes on the container's
  **children**. They stay flex/grid items of the parent, so the parent's gap holds (the Shake-Up's
  TOKEN POOLS gap closed when the fade went on a box of its own). And a child can't undo its parent's
  opacity or filter, so a box that holds a viewer's own part is never faded and the fade moves down
  to its siblings, along the way to the part. That is one selector in `app.css`, with no marker on
  the siblings and no split wrapper: it fades every box of a copy that has no own part inside it
  and none above it. Nothing fades twice and nothing own is touched.
- **Own parts: `data-watching='off'` and `data-own`.** `off` is a block the viewer can act in or
  read as their own: "While you wait", the host's earned makes while guests owe, a locked War
  ballot (`OwnSettled`, the simultaneous-reveal ballot). `data-own` is the **who-line** ("Waiting on
  ◆ lyn"), which sits inside `StepHeading`, beside the step label that does fade. A new own
  part takes one of the two attributes and nothing else. The **player row above the copy**
  stays in full colour as the key to it: the faded names beneath are read against it.
- **Nothing `position: fixed` inside a copy.** A filter makes the faded box the containing block of
  its fixed descendants. Nothing fixed opens inside one: the asset sheet and the sheets built on
  `RetinueSheet` portal to `<body>`, and the Prologue's claim modal opens only on its own player's
  screen. `watchingCopy.test.ts` names every file that declares `position: fixed`.
- **Two tests hold the two rules for real.** `watchingCopy.test.ts` reads the selector (no fade on a
  box that contains an own part, none on an own part or inside one) and the fixed list.
  `tests/e2e/helpers/fadeAudit.ts` checks a live page for the same, and that every word of a copy is
  under exactly one faded box (a `display: contents` child would take no filter and leave its words
  looking live). A new copy spec calls `expectFadeSound`.
- **Who it is for.** `heading.watching` (`lib/stepHeading.ts`), derived from the same waitees as
  the who-line, so the fade and "Waiting on ◆ lyn" can never disagree and flip in the same render:
  the first waitee finishing, or the viewer readying. It is off for every waitee (never another
  waitee's copy). An open roll is not exempt: it is drawn above the switch, so a player done but
  still changeable keeps their own live roll or ballot, while the body below is still a copy.
- **Where it sits.** `ResolvingCard` (every plan's open step: heading, error, body, but not the
  finished lines), `PlanPanel`'s preparation page, the scene setup form with its heading, the
  Shake-Up's frame and open step, and the Prologue's three copied steps with the page's heading.
  The player chips and the finished lines are the viewer's own, outside it; the who-line is inside
  the heading's wrapper and keeps its own colours through `data-own`.
- **What is in it: the first waitee's own screen, by drawing the panel as them.** A copy is not
  designed; the plan panel is rendered with `ctx.currentPlayerID` set to `heading.copyOf` (the first
  of the server's acting ids; `lib/plans/copyContext.ts`), so every "am I the actor" a panel works out
  is theirs, in their words ("you" included), and the copy matches their screen by construction. The
  test is literal: set it beside their screen; only the fade, greyed-out buttons that do nothing,
  and what the viewer may not see may differ. A panel therefore has **no branch of its own for a
  watcher**: write the actor's screen once. Two things need the real viewer, in `ctx.viewerID` /
  `viewerOf(ctx)`: what the viewer may not read (decide it from the viewer's own payload, never from
  the drawn-as id: a copy lists secrets by existence, not by what the actor has read) and the viewer's
  own optional move, which sits below the copy under its own sub-heading in `data-watching='off'`.
- **Its controls do nothing.** `use:copyGuard` (`lib/copyGuard.ts`) on the switch's container swallows
  every press, keystroke and change on a control inside a copy, except anything that only reads (a
  disclosure, `aria-expanded`, or `data-reads`) and anything inside a `data-watching='off'` wrapper.
  The guard also marks each blocked control `aria-disabled` and `data-copy-inert`, for assistive tech;
  no stylesheet draws a look for that marker (see "A copy's buttons" below).
- **The row above a copy: "Ping me when it's my move ›"** (`WatcherPingRow`, `lib/pingMe.ts`; the 2026-12-08
  ruling). A tap row led by the notifications bell and ending in the arrow, the first line of the play column, for a viewer looking at a copy on a
  device that won't get a push (push off, blocked, or iPhone Safari not yet on the Home Screen; hidden when it
  is on or the browser can't do push). It is **the viewer's own and is never faded**: it sits in the page's
  play column, outside every `[data-watching]` box, so the fade can't reach it and it needs no `data-own`.
  It is an offer: the bell (decorative; the words name the row), no warning mark, no orange. It opens `/profile#notifications` and never asks the browser
  itself. **How the page knows a copy is on screen:** `copyPresence` reads the fade's own switch
  (`[data-watching='true']` under the play column), so it is true in every phase by construction and a
  new copy needs no wiring. A view that draws `false` for a player who keeps their own screen (the
  Prologue's done-but-changeable, a Shake-Up pick already made) never counts: each of those views
  publishes its own `watchingCopy` and the page's heading fades on it, so a live screen's heading is never faded.
  The row's sides and the space under it are the play area's own in each phase (`WatcherPingRow`'s `inset`), so it
  sits level with the step below it, 16px above the who-line everywhere. The device's push state is read once for
  the page (`trackPushState`), so the row arrives in the copy's own frame.
- **A live step is untouched.** `data-watching='false'` has no rule: nothing is faded.
- **A viewer's own optional move inside a copy** (the host's earned makes while guests owe, and ending
  a festivity once it is endable) is not part of the copy: wrap it in `<div data-watching="off">`,
  which keeps it out of the fade.
- **A copy's buttons are drawn as the actor sees them, and only the fade dims them** (owner,
  2026-12-08, amending round 16's "drawn, greyed out"). A main button is deep gold, a chip, option card
  or checkbox keeps its own look, all under the same fade as the words; they are never dropped and do
  nothing (`copyGuard`). So nothing re-styles a control for being in a copy: no rule is keyed on
  `[data-watching='true']`, and the disabled looks leave out `[data-copy-inert]` (the guard's mark, set so
  assistive tech hears "disabled"). A control the actor's own screen also draws locked (a Pay button with
  nothing picked yet) is locked for real, and keeps the locked look in the copy. Two tests hold this:
  `watchingCopy.test.ts` (no stylesheet keys a rule on a copy or on the guard's mark, and a guarded chip, card,
  button and checkbox look as an unguarded one) and the e2e audit. Anything that only reads (a disclosure,
  an asset card's sheet) still opens.
- **The container adds no box** (`display: contents`), so wrapping a step in it moves nothing. For
  that reason put the attribute on a wrapper, never on an element that has its own layout.
- **`--color-text-gold` and `--color-theirs`** were made tokens of their own so the old grey switch
  could push them down without touching what shares their colour. They are still aliases of
  `--color-accent` and the secondary shade and now do no separate job.

### Borders

| job | token | for |
|---|---|---|
| **piece** (warm) | `--color-border-piece` | game pieces: asset and peer cards, marginalia tiles |
| **control** (neutral) | `--color-border-control` | controls: buttons, chips, inputs |
| **divider** | `--color-border` | the thin line between neighbouring rows |
| **quiet** | `--color-border-quiet` | quieter still: the rules between the record's rows |

A die is a game piece, but it is the exception to the warm border: its edge
keeps its owner's colour.

Warm borders go on game pieces and neutral ones on controls, and a piece's
fill stays neutral. Both box borders are drawn to reach about 3:1 against the
page, the contrast WCAG expects of a control's edge, so that anything
touchable has a visible outline. (Against a raised fill the same two lines
measure about 2.7:1, and about 2.4:1 against raised twice.) The antique gold,
`--color-border-warm-antique`, survives only as ornament: the engrailed
divider and the duel's die tray.

Draw a box only around something a player can touch: a control, a game piece or a sheet.
Group everything else (panes, steps, sections, lists) with a heading and
spacing; the most a list needs is a divider line between its rows.

### Gold: two tiers, two meanings

| job | token | for |
|---|---|---|
| **deep gold**: the game | `--color-accent` (as text: `--color-text-gold`) | the brand, the main button, crowns, the viewer's own score on the Prologue board, important log lines, and headings' *words* (`--color-text-gold`) |
| **bright gold**: you | `--color-you` | the border of what you've picked, your focus ring, the waiting glyph on your chip (never on Play: that is the red badge) |

Keep bright gold off headings and off fills. **A selected thing gets a 2px
`--color-you` border and no fill**, plus bright text on a chip or a tick on a
card. The main button stays deep gold, which leaves bright gold for exactly
three things: your picks, your focus and the waiting mark.

Focus ring: `outline: 2px solid var(--color-you)`. The shared recipes (buttons,
chips, rows, sheets) all use it.

### Meaning colours

Never rely on colour alone. Pair each meaning colour with a word, and each
player colour with a shape, so the screen still works for colour-blind
players.

- **red** (`--color-danger`, `--color-danger-muted`): things lost or at risk
  (errors, at-risk assets, Mar, torn marks, the "never" tone), and war.
- **orange** (`--color-warning*`, `--color-leveraged`): caution. Two jobs, two
  names: `--color-warning-border` for a border, and `--color-warning` for text
  and for the brighter step a warning border takes when its element is
  interactive.
- **green** (`--color-success`): it worked (Make, success), or someone's online.
- **blue** (`--color-highlight`, `--color-info`): something to gain, or
  information.

Options a player is choosing between stay uncoloured (Aid and Interfere are
told apart by their words and position), because colouring one would steer
the choice. Results and states may take a meaning colour. Status words such
as "Resolving" or "Set aside" are plain secondary text, not chips.

### Player colours

Categorical, owned by `lib/playerColor.ts` (`DEFAULT_PALETTE`, with the names in
its comments), with a reference block in `app.css` whose agreement
`designTokens.test.ts` enforces. In seat order: **Lavender, Peridot, Rose,
Sapphire, Turquoise**.

- **Seats are filled in join order, and the table's creator is seat 1.** Most
  tables are small, so they use the earliest, most distinct colours. Re-check
  that order whenever a colour is tuned.
- Their lightness differs on purpose, between about 5 and 9:1 on the page,
  because colour-blind players separate them mostly by lightness. Each is also
  at least ΔE 15 from every meaning colour.
- **A player colour is paired with a shape** wherever it stands for a player
  and no name is nearby (owner marks, for instance, though not bylines), and
  beside every name in the player row so the key is always on screen. The
  shape replaces the old colour dot; it doesn't join it. In seat order:
  **Lavender diamond, Peridot triangle, Rose square, Sapphire drop, Turquoise
  gem.** `shared/PlayerShape.svelte` draws them from `lib/playerShape.ts`; a
  seat's colour and shape both come from `seatIndex()` in `playerColor.ts`, so
  pass the Player (or a seat) and never pick either by hand. 12px is the
  smallest size.
  Dice don't carry a shape yet: a die's edge stays in its owner's colour, and
  the log names whoever committed it. The one exception is the duel's bouts, which opt
  in with `DieTile status`: each column names the owner there, so the edge is the die's
  state instead (white in play, green won, red lost, grey tied, always with the word). A player's shape is never a circle (the
  status dot's form) or a star (the main character's mark).
- Selection is never shown in a player colour.

Spend them sparingly: in chat a message colours its **byline only** (never
byline + rule), a **system-log body colours the player names inside it** (the
log reports what a player did, not what a character said; see the
`player-name` convention under Typography), and **a peer's name in a scene is
italic in its owner's full colour**, the way a peer's name reads everywhere else.
Inside a scene the story is the point, so peers are loud; table-talk is the aside and
is quieter (see Typography and "Messages"). **A peer's colour is always its owning
retinue's**, never the player currently roleplaying it; the byline's faint `(name)`
tag identifies a borrower. Grey (`--player-unknown`)
means "a player you can't see or can't find": a hidden source, or an id that
matches nobody. It is upright, with no shape, and is never used for table-talk
or to mean "a quieter player".

### Rules of thumb

- **Adding a colour = picking an existing step.** A genuinely new primitive
  requires updating ADR-009 (the bar: no step within ΔE ≈ 6 fits the role).
- **Never average, never invent midpoints**: when two colours should be one,
  keep the incumbent.
- **Semantic names describe roles, not usage sites.**
- **State variants are recipes, not hand-picked hexes**:
  - fill hover: `color-mix(in srgb, <fill> 92%, white)`
  - border hover: `color-mix(in srgb, <border> 75%, white)`; a control's is the
    token `--color-border-control-hover`
- `rgba(0,0,0,…)` / `rgba(255,255,255,…)` washes are fine: they're opacity
  effects (shadows, scrims), not palette. Only sheets and the peeks cast shadows.

## Type, gaps and corners

Three scales, each with a fixed number of steps and one job per step. Adding
a step is the owner's decision, not a convenience: a case that seems to need
13px is a case for changing the copy or the layout. Before the redesign,
sizes and gaps had drifted into dozens of near-duplicates differing by
fractions of a pixel, which is what the guard now prevents.

### Text sizes

Sizes are in rem, so the browser's text-size setting still applies. **12px is
the smallest anything gets**: thin serif strokes start to fragment on a phone
below it.

| token | px | for |
|---|---|---|
| `--text-label` | 12 | timestamps, uppercase labels, **a sub-heading inside a step** (deep gold, uppercase, letter-spaced) |
| `--text-small` | 14 | secondary lines, log lines, chip names, tab labels, finished steps, **a field's prompt**, the who-line above a step heading |
| `--text-body` | 16 | chat, step text, **every input** |
| `--text-heading` | 18 | the open step's heading, sheet titles, the title bar, and the peers of a set piece |
| `--text-title` | 22 | page titles, and the name on an asset's peek |
| `--text-display` | fluid | the landing page's cover title only, in `--font-display`: the one documented exception |

Inputs use `--text-body` without exception: iOS Safari zooms the whole page
when a focused input is set below 16px. "Inputs" means the text-like types: the
global input look in `routes/+layout.svelte` leaves checkboxes and radios out. The
app has no plain ones (see **Checkboxes** under Recipes).

### Gaps

One set for `padding`, `margin` and `gap`, in rem. The steps are spread far
enough apart that you can see which is which, so spacing alone can show what
belongs together, and that is what makes most boxes unnecessary.

| token | px |
|---|---|
| `--space-1` | 4 |
| `--space-2` | 8 |
| `--space-3` | 12 |
| `--space-4` | 16 |
| `--space-5` | 24 |
| `--space-6` | 32 |

### Corner radius

A corner radius tells you what sort of object you're looking at.

| token | px | for |
|---|---|---|
| `--radius-piece` | 4 | game pieces: asset and peer cards, marginalia tiles, dice. Close to square, like paper or a card |
| `--radius-control` | 8 | buttons and inputs |
| `--radius-chip` | fully round | chips |
| `--radius-sheet` | 12 | sheets, on the **top corners only**: `var(--radius-sheet) var(--radius-sheet) 0 0` |
| `--radius-dot` | circle | status dots only: a player's mark is a shape, so circles are reserved for status |

### Choosing a step

Pick by what the thing **is**, not by the nearest value. A `0.82rem` caption
becomes `--text-small` or `--text-label` according to its job, even if that
moves it by a pixel or two. Never nudge a size or a gap to cure a single word
stranded on a last line: `app.css` sets `text-wrap: balance` on headings,
labels and buttons and `text-wrap: pretty` on paragraphs, once, for the whole
app. A single stubborn case is fixed by editing the copy.

### What the guard accepts

`scaleTokens.test.ts` fails any `font-size`, `font`, `padding*`, `margin*`,
`gap`, `row-gap`, `column-gap` or `border-*radius*` whose value isn't a token.
It reads `<style>` blocks and style attributes: `style="…"`, `style={…}` and
`style:prop`, including string and template literals inside their expressions.

- **Allowed:** `0`; `auto`; `normal`; `inherit`, `initial`, `unset`, `revert`;
  a `var()` of the right family; a local custom property
  (`var(--chat-strip-height)`), though its fallback is judged too; and
  `calc()`, `min()`, `max()` and `clamp()` whose every operand is a token, `0`
  or a bare multiplier. A **negative margin** is `calc(-1 * var(--space-2))`;
  padding around a notch is `calc(var(--space-3) + env(safe-area-inset-bottom))`.
- **Rejected:** any other number with a unit, including `em`, `%` and `vw` (even
  inside `calc`), keyword sizes such as `small`, a token of the wrong family
  (`padding: var(--text-body)`), a token that doesn't exist (`--space-7` would
  silently render as nothing), the old size-named `--radius-sm/md/lg` (they no longer exist), and a gap
  smuggled through a custom property: one named `*-gap`, `*-gutter`,
  `*-padding`, `*-margin`, `*-radius` or `*-font-size` is held to the same rule.
  Writing `!important` after a literal doesn't help.
- **Not its job:** widths and heights (`layoutTokens.test.ts`), `line-height`,
  `letter-spacing`, border widths, and styles set from a `<script>` block.

## State channels on a player row

Wherever the app draws a player — the table page's player row,
`TableRoster` (lobby seats, ready roster, retinue tallies), the profile's rows —
each fact gets **one** channel, and it is the same channel on every surface:

| fact | channel |
|---|---|
| **identity** | the player's shape and their name in their colour; the current player always reads **You** |
| **waiting on** | the clock mark: bright gold on you (`tone="you"`), secondary on anyone else |
| **at risk** | the red badge on your own chip's corner, with no number (the count is in the retinue). Other players' chips carry none |
| **ready / not ready** | words in the row's trailing slot, never colour |

There is no gold border, no glow and no ring: the clock is the one way to say the
game is waiting on someone, and bright gold on it is reserved for you. A row where
everyone glowed would be shouting at you about other people's business, which is
why only your own clock is gold. A player's colour only ever identifies that
player; a selection and "you" are shown some other way.

**Online presence is not drawn on a player row.** It was a green ring on the
lobby seat and the profile pill; it was removed in the same pass. It put a
second colour channel on an element that already carries an identity colour
and a status colour, and turns here are days apart, so "online right now" is
weak information. Presence still reaches a screen reader through the row's
state words, and `RetinueView` still shows it **with a word beside it** —
which is the form to reuse if it ever comes back to the pills ("last seen
2 days ago" beats a dot, needs no legend, and cannot be mistaken for a
player colour). Do not reach for a green ring again: `--color-success` sits
ΔE 6.0 from player-3's jade, right on the near-duplicate bar.

**At-risk is red ink** on an asset card's count and caret and on the open card's
"Add a marginalia" line (it has no box now), and a red rim + red-300 ink where it is a box, as on
the closing stage's checklist row. On an asset card it is red on **your own** assets only, in the retinue and in
every picker (ruled 2026-12-02): you can't add a note to someone else's card, so red there is a warning you can't act on.
The screen player decides whose cards are theirs: the owner must equal `viewerID` (a watcher's copy
passes the copied player, so the copy shows that player's red). On the player row it is the
red badge (`CornerMark tone="act"`, `--color-danger`) on **your own** chip only: a
notification is about you, and nobody else can act on it from there. The retinue is
where the count lives, because it is where a player can act on it.

**Marks: a red badge for what needs you, a blue dot for what's new.** Two
notification marks, after the two patterns players already know (an app icon's red
badge, Mail's blue unread dot). **The test:** if looking clears it, it's the blue dot;
if only acting clears it, it's the red badge.

| mark | colour | means | where |
|---|---|---|---|
| **red badge** | `--color-danger` | something behind this door needs you to act; it stays until you do | Play's tab and column name while it is your move; your own player chip while one of your assets is needlessly at risk; Chat's tab and column name, in the blue dot's place, while an unread message pings you (owner, 2026-12-05; `panes.ts` `paneMarksFor`, `chatFeed.ts` `hasUnreadMention`). Chat's is the one that clears on reading rather than on acting: you can't act on a ping, only read it. The ping itself is marked on the message, always, and adds nothing to the header's waiting marks |
| **blue dot** | `--color-highlight` | something is new since you looked; it clears when you look | the Chat and Public Record tabs and column names, the Laws and Rumors sub-tabs, a shut chat span, the Tones row in the chat header, a law or rumor you haven't seen, a profile row with unread chat, a player chip whose retinue changed, the mark that changed on a shut asset card in a retinue, a new line in an open one |

**The Tones row's dot is the one dot that does not roll up** (owner, 2026-12-04). It
lights on the header row's label when someone changes a tone (a tile cycled, or a
topic added) and clears when the player opens the Tones sheet; a change made while
the sheet is open leaves nothing behind, and a player's own change never lights their
own dot. Laws and Rumors roll their dots up to the Public Record tab, but this one stays
on its row: the Chat tab's and column name's dot mean new messages only, so on a phone
it is visible only while the Chat pane is open. Only the header row wears it, not the
lobby's "Adjust the tone of the game" row or the closing stage's "Tones: last chance"
row, and the lock at the Main Event is not an event that lights it. It says "something
changed", never who or what: tones are anonymous (migration 068's marker is a bare
counter in the private marker table).

**The changed-asset dot has three layers** (owner, 2026-12-05; `#lib/assetNews`). It lights
for a note added, a note torn (the tear that destroys the asset included), a secret the
viewer can newly read, and an asset newly in a retinue; not for edits, and never for the
viewer's own change. (1) The **chip** of whichever retinue now holds the asset, in the
corner where the red badge sits on your own; opening the retinue clears it. (2) On the
**shut card**, the small dot on the mark that changed: the type glyph for an asset new to
the retinue (its notes then carry none of their own), the open eye for a learned secret,
the note count for a note added or torn; opening the card clears them. (3) On **that
opening only**, each new line wears the inline dot at its end. Retinues only: a card in a
picker never wears it (`AssetCardSelectable`'s `newMarks` and `newNoteIDs` are opt-in, and
only `RetinueView` passes them). Changes before the Main Event light nothing.

On a door's **label** (a tab, a column name, a sub-tab, a chip, a shut chat span) both
are the same drawing on the label's top-right corner: a 10px dot ringed in the page
colour, from one component (`CornerMark`, which `NewDot corner` wraps), so the
placement can't drift between the chip, the tabs and the sub-tabs. It adds no width.
**Beside words, or on an entry that is itself new**, the blue dot stays inline (8px,
`NewDot`), **at the end of what is new, at the right of its first line, never before it**
(owner, 2026-12-05). **The test:** cover the dots; no text has moved. The profile's
"● 4 unread" is the exception: there the dot leads the words that say it. Where the new
thing has a **mark** of its own, the dot goes on the mark instead, as a smaller corner dot
(8px, `NewDot corner small`, ringed in `--corner-ring`, the surface under it): a shut asset
card's type glyph, open eye or note count. The two never fall on the same door: on your
own chip, where both can apply, the red badge shows. The gold clock stays on chips,
rosters and the profile, where it answers "who is the game waiting on?"; it leaves
the Play tab, whose badge answers "where do I go?". The status dots are new (blue),
needs you (the red badge) and online (green). Two players are blue (Sapphire,
Turquoise); they are shapes, never circles, and ΔE 15+ from the dot, but if playtesters
confuse them with it, reopen the ruling.

**Player colours** (categorical, owned by `lib/playerColor.ts`; reference
block in `app.css`, sync enforced by `designTokens.test.ts`) are jewel
tones balanced to a 5.2–7.0 contrast band on the page bg — legible as
small byline text, no player louder than another. Spend them sparingly:
in chat a message colours its **byline only** (never byline + rule), a
**system-log body colours the player names inside it** (vivid — the log
reports what a player did, not what a character said; see the `@@id|name@@` mark
convention under Typography), and
**a peer's name in a scene is italic in its owner's full colour** — the way a
peer's name reads on a card or a log line, since a peer is loud in the story.
Table-talk is the aside: inside a scene its name is a faint tint of the speaker's
colour (`color-mix`, 35%, into `--color-text-faint`), so the colour still says who
without competing with the peers. **A peer's colour is always its owning
retinue's**, never the player currently roleplaying it (scene present
lists, IC bylines, the persona picker); the byline's faint `(name)` tag is
what identifies a borrower. Grey (`--player-unknown`) means "a player you
can't see or can't find" (a hidden source, or an id that matches nobody),
drawn upright with no shape — it is never used for table-talk speech, which
keeps the speaker's own colour, and never means "a quieter player." Where a
name is drawn, `<PlayerName>` does it: see "Inline text".

## The Public Record's lists

What the pane shows once a chip is chosen. Both lists are plain text between hairlines: boxes are
for controls, and a record is read, not pressed. `PublicRecord.svelte` and
`LawsRumors.svelte`; the pure rules are in `lib/recordLines.ts`.

**Events**

- **A row is its number and its lines.** The number is faint and does nothing; an empty row is
  only its number. A hairline (`--color-border-quiet`) closes each row. The **current** row has a
  deep gold number and a 2px deep gold bar down its left edge (an inset shadow, so it never moves
  the row), and no fill. A row the plan picker points at takes the info blue for the same two
  marks instead.
- **A line is a tappable row** (`tapRow.css`, 44px): the preparer's or author's shape, the name,
  at most one status word, then `RowMark kind="arrow"`, since a line opens Chat somewhere else.
  The caret means "expands in place" and would be wrong here. A scene line draws the scene mark
  (`LogMark` family `scene`) in place of its "Scene:" word and truncates to one line; the tap
  opens the whole thing.
- **The one status word** (`.status-word`, small capitals): `Resolving` on the plan being
  played (plain secondary text); `Make` (green) or `Mar` (red) on a resolved plan; `No effect`
  (plain) on a plan that closed without a roll, which the server stores as a resolved plan with a
  NULL result; nothing on a future plan. **Make War and Clandestinely Liaise never show Make or
  Mar:** the server stores "make" when either ends, but the book gives neither one. A test pins it.
- **Rankings** are marked by a row of small scallops either side of the podium (`LogMark`
  `ranking`, deep gold), after rows 4, 8 and 12. **The Shake-Up row** draws the house burst
  (`LogMark` `shake_up`), faint until the Shake-Up is under way; its three E / K / P pips appear only
  then. A pip is a 20px square with a piece's corner (`--radius-piece`), not a circle: done is filled,
  the act in play is outlined in gold, the rest are quiet.
- **Before play** (the lobby, tone setting, the Prologue) the same thirteen blank rows show, with
  one line saying when play starts.

**Laws and Rumors**

- **An entry** is text at body size with its bylines under it, a hairline (`--color-border`)
  between entries, and no card. The list's own total ("2 laws") is faint 12px text at its top;
  totals never go on a tab.
- **A byline** is a faint label, then the player's shape and name in their colour ("Proposed
  by", "Signed by", "Spread by"). A hidden source reads "Unknown" in the unknown-player grey, upright, with **no**
  shape (see "Inline text"). A rumor's "About" line, above its text, names the asset, in italics
  as every asset name is, with the shape of whoever owns it now.
- **The "new" dot** (`NewDot`, blue, inline here) ends the first line of an entry above the viewer's marker. It is drawn against the
  marker **as it was when the list opened**: the table page reports a list as seen the moment it
  is on screen, and the dot must outlive that. Switching list, or leaving and returning, opens
  it again against the newer marker. An edit made through the entry's own Edit button isn't new to
  its writer.
- **Edit** is the house secondary button (`action-btn secondary`, 44px), shown only on an entry
  you wrote.
- **Treaties** are a group of their own below the laws, shown only when the table has one, so a
  treaty never reads as a law a decree could amend. Its total is "1 treaty", like the laws'. A
  treaty is a plain entry like a law: the agreed terms, then two bylines, "Ending" with the war's
  name (`WarName`: the barbute and the red the war carries everywhere) and "Agreed by" with each
  player who agreed (shape and name). It has **no Edit button**: everyone agreed to those words.
  It counts toward the Laws tab's "new" dot and draws its own dot as a law does.
- **Truths** are a group of their own below the rumors, shown only when the table has one, under
  "1 truth". The heading is the only mark: no entry repeats TRUTH there (the "Laws, rumors and
  tones" card, which has no such heading, marks each one). A truth is its words alone, a question
  before its answer in `--color-text-secondary`, with **no byline and no Edit button**. It counts
  toward the Rumors tab's "new" dot and draws its own dot as a rumor does.

## Typography

- **Sizes** are the five `--text-*` steps above. Fonts follow.
- **Fully serif.** `--font-serif` (Spectral) drives body, headings, prose.
  `--font-display` (IM Fell English) is texture: the big cover-style hero, and an
  asset's name on its peek at `--text-title` (owner, 2026-12-11). Never smaller.
- **Italic means an asset and nothing else.** Asset and peer names are italic
  in all running text, headings, buttons, chips and log bodies, drawn by
  `<AssetName>` (the log's `**…**` mark renders the same class). Nothing else
  is italic: not an empty state ("No laws yet"), a pending chip, a side note,
  a game term or a screen name, and not a player's own words. In Help only
  the book's title is italic, as the title of a work always is. A guard test
  (`shared/inlineText.test.ts`) holds the list of files that may declare
  `font-style: italic`. The few exceptions (an asset's own card title) are in
  the table under "Inline text".
- **Typography identifies what a word is, not how loud it is.** Log bodies
  carry two server-written marks and no more: `**name**` for an asset
  (`.asset-name`, italic) and `@@id|name@@` for a player (`.player-name`, that
  player's colour): the same classes the components use, from one sheet,
  `shared/inlineText.css`. Verbs and
  everything else stay plain — importance is already carried by the row's
  tier. Both marks are emitted in `handler/system_posts.go` and parsed in
  `lib/logMarkup.ts`; posts written before a mark existed simply render
  plain.
- **Inline text** has three kinds, each with its own component: see "Inline
  text" below.
- **Bold** is reserved for standalone numeric counters (rank/status
  numbers, badge counts), plus the label of the main button, where dark ink on
  a gold fill needs the weight to stay legible. Names, labels, and values stay
  regular weight.
- **Headings are not an exception.** `+layout.svelte` resets `h1`–`h6` to
  weight 400, because the UA default would otherwise put every heading in
  the app on Spectral's 600 cut. Headings carry hierarchy through size,
  gold, uppercase and letter-spacing; weight is not a fourth channel. A
  heading that needs weight overrides locally, with a reason.
- Uppercase labels (badges, section headings) carry letter-spacing
  (`0.05–0.14em`) and small sizes; they are labels, not emphasis.

## Inline text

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
| Inside a player chip (`PlayerChips`) | Keeps the player's colour: the chip is the player, and its border shows the pick | n/a |
| Inside a greyed-out control (a disabled button, or a chip that can't be picked: `.unavailable`) | Faint, with everything else in it, a player chip's shape included | Faint |
| Read-only mirror of someone else's step (its chips are `disabled` for the browser, but not `.unavailable`) | As above for where it sits, under the copy's fade (below): a player chip's name and shape keep their hue | As above |
| Your own name | In your colour like anyone's. "You" and "your" stay plain words (except the bright-gold "Your move") | n/a |
| A set piece's peers (`<AssetName setPiece>`) | n/a | Italic, deep gold, 18px: the one place an asset takes a colour of its own, because the game is staging the moment two named pieces meet |
| An asset's own card or sheet title | n/a | Upright: the card is the thing, not a mention of it. A peek's title is in `--font-display`, centred between its marks |
| An `<input>` value or `<option>` text | Plain: phone browsers don't reliably style them | Plain |
| A player's own words (quote, law, rumor, decree, scene text, chat) | Never parsed: stays plain | Never parsed: stays plain, nothing italic |
| A hidden source, or a player you can't find | `--player-unknown`, upright, no shape | n/a |

Inside a control the control's text colour wins, **by inheritance, not by props**: `inlineText.css`
sets `color: inherit` on a name inside `.action-btn`, and inside `.chip` unless it is `.fixed`, so
no caller passes anything down. The faint rule for a chip that can't be picked is keyed on the
`.unavailable` class (`PlayerChips` sets it from `isDisabled`), never on bare `:disabled`, which a
read-only mirror's chips also have. A chip lays its children out as flex items with a gap, so a label that mixes words, a name and an asset goes in one `<span>`, or each piece gets the gap. Neither a name nor an asset shows a player colour on a selection:
a pick is the control's own bright gold, never a player's colour.

**A name that opens its peek** (DECISIONS "Asset peeks", owner, 2026-12-11). An asset's name in
text can be pressed to read its card without leaving the screen, and typed text stays where it is.
`AssetName` does this itself when it is given the asset's `id`; a name alone never presses, because
names are not unique.

A **log line** is an HTML string, so its names get their ids another way: a server line marks a name
with `assetMark(id, name)` (0 for a name with no asset yet), the post carries the ids in
`system_data.asset_refs` with the body unchanged, `renderLogBody` draws the same span, and the feed's
`use:logPeek` handles it. Lines written before the ids stay plain.

- **It looks pressable**: a faint dotted underline in the text's own colour. The line goes solid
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
roll included), a scene's situation. Not a name, a secret, a question, chat, any other roll's
narration or a scene's record line. `RecordField` places it.

- **It reads as a pressable name** (the same underline and states), in `--color-text-secondary` at
  `--text-label`, upright, since italic means an asset.
- **Under its field at the right,** sharing the hint's line. It moves left (`left`) when at the right
  it would sit beside or directly above another control or another line of small text; where a
  control runs the whole width below, it stays right.
- **Its tap box hangs down from the words,** 24px tall, taking no room and covering no other control.
- **It opens `peek/RecordCard`** in the same `PeekLayer`, placed and closed as an asset's card is, one
  peek at a time across both. Reading it marks nothing as seen.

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
"Player colours"). Quoted text keeps its curly marks and is never italic.

**Round 6 builds on this.** The step heading's who-line colours names, the set piece's peers take
their deep gold and a quote's label sits over centred text: see "Play steps".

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

## Layout widths

The table page has three panes: the **Public Record**, **Play** and **Chat**. A
wide window lays them out side by side as columns; a narrow one shows fewer at a
time and switches between them with tabs. Each pane is drawn at phone width, so
the layouts differ only in how many fit across. The breakpoints are device widths, and the group
widths are derived: when a new device class ships, choose its breakpoint from the device and recompute
the group from the formula rather than inventing values.

| token | px | derivation |
|---|---|---|
| touch minimum | 44 | Apple HIG / WCAG 2.5.5 (`--size-tap`) |
| gutter | 8 | the gap between columns, and a column's content inset from its edge (`--space-2`). No padding outside the outer two (owner, 2026-12-11) |
| column band | 360–440 | narrowest (Galaxy S) → widest (iPhone Pro Max) mainstream phone: `--layout-column-min` and `--layout-column-max` |
| two columns | 744 | the width of an upright iPad mini. Two narrowest columns and their gap (728) fit with room to spare. Chat docks on the right |
| three columns | 1112 | the width of an iPad on its side. Three narrowest columns and two gaps (1096) fit with room to spare. Every pane is a column |
| group, two columns | 888 | `--layout-group-two`: two caps and a gap. The widest the column group gets; the title bar and the player row are this wide, centred |
| group, three columns | 1336 | `--layout-group-three`: three caps and two gaps. The same, for three columns |
| play content box | 344–424 | a column minus 8px of padding on each side: the box a plan or scene panel must render in |

The two breakpoints live in `lib/breakpoints.ts`, and `layoutTokens.test.ts`
pins them to the device widths, checks that the narrowest columns fit inside
them, and checks that `app.css` builds the group widths from the column cap and
the gutter, once. Spare room is shared equally between
columns up to 440 each; past that the group is centred. The bar heights are tokens too: `--layout-title-bar`,
`--layout-column-head` (a column's name bar, the same height as Chat's header so
the three line up) and `--layout-tab-bar`.

| width | what the table shows |
|---|---|
| under 744 | one pane at a time, with a three-tab bar at the foot. The table always opens on Play |
| 744 to 1111 | two columns: Chat on the right, and on the left either Public Record or Play, with two tabs at the foot of that column |
| 1112 and up | three columns, no tabs, each starting with its name |

The title bar and the player row are as wide as the column group (`--table-group`:
the window when it is narrower, else the cap for the layout) and centred with it, so
Home, Help and the chips keep the gutter inside the columns' edges and line up with
their content. The player row's bottom border still runs the whole window; only its
contents and fades stop at the group's edges. The Public Record's Events / Laws / Rumors chips sit at the foot of its
column at every size, above the tab bar, and show only while that pane does. A
sheet takes its column's width and opens over the column that launched it, leaving
the other columns visible and usable (see `RetinueSheet.svelte` and
`lib/sheetHost.ts`); on a phone it covers the screen.

Rules:

- Viewport `@media` / `matchMedia` may appear **only** where the layout itself
  changes, and only with the two breakpoint literals (or their `max-width`
  complements, 743 and 1111). JS reads them from `lib/breakpoints.ts`; the table
  page reads the layout once, through `lib/tableLayout.svelte.ts`.
  `layoutTokens.test.ts` fails anything else.
- Components adapt with `@container` against their column, or with fluid
  CSS — never against the viewport. The play column is the named container
  (`column`). Container-width allowlist: 300 (a squeezed column) and 400 (the
  asset card's compact meta line). The prologue tile grid needs none: it is
  two columns at every width.
- **One screen gutter: 8px from each side, on every screen of the play column**
  (owner, 2026-12-09). The Main Event, the lobby, the Prologue, the Shake-Up and
  the end all give their content the 344–424 box above, and a heading shares its
  edge. So do the title bar, the player chips and a watcher's ping row above them,
  and the Public Record's lists. Each pads its sides by `--layout-gutter`, so the
  trial's outcome is one line in `app.css`; a new screen reaches for the same
  token. It is not the gap between columns in the table above, which stays 8px
  whatever this becomes. The title bar is the exception in how it gets there (owner,
  2026-12-11): it has no side padding. Home and Help are 44px tap boxes that run to
  the screen's edge, and each pins its 20px icon `--layout-gutter` in, so the icons
  line up with the chips below (centred in a padded box they sat about 20px in).
  The cost, accepted: the desktop hover tint shows the icon off-centre in its box,
  and the focus ring is drawn inside the box so the screen's edge doesn't clip it.
  Help's pin is the `atEdge` prop of `HelpButton`; the site header's and the home
  page's Help keep the icon centred. The title's side margins are 4px, not 8, so
  that "Row 13 · Clandestinely Liaise" fits beside the podium at 375px (owner,
  2026-12-11). Before this the four phases the page heads sat 16px in (the
  chips too, and the title bar 4px), and nothing said why. Not a platform
  convention: Material, Carbon and others put words about 16px from the edge on
  a phone, so this is on trial in production; if something feels too close to
  the edge, this is the rule to revisit.
- Design and verify at 360 first. Every layout promise in this guide (one line,
  one height, side by side) holds from 360 to 440. Below 360, down to 320 (WCAG
  1.4.10's reflow width: a 360px phone with its screen zoom turned up, older
  foldable covers), the only promise is that nothing scrolls sideways, nothing is
  cut off and every control still works; wrapping and taller rows are fine there.
  Get there with fluid layout and `min-width: 0`, no dedicated styles. Widths in
  this guide are screen widths unless they say "content box": the play content
  box is a column minus 8px of padding on each side, so a 360 screen gives a 344
  content box.
- Cap-and-center: above its cap a column stops growing and margins take
  the slack. No width is ever a percentage of the window.
- The derivations above measure from the **raw viewport**, so the table
  route's `main.full-bleed` (`routes/+layout.svelte`) must add no
  horizontal padding and no auto inline margins — any gutter there comes
  straight out of the columns, and a shrink-to-fit `main` collapses
  it entirely. Pad inside the columns instead.
  `layoutTokens.test.ts` fails a gutter.
- A pane that isn't showing stays laid out but hidden (`visibility`, not
  `display`), so its scroll position and state survive a trip to another tab.

## Layout & interaction

- **Mobile-first.** Design and verify at a narrow viewport (360px) before
  desktop. Tap targets ≥ 44px (`min-height: var(--size-tap)` on buttons and rows); the
  exceptions are a pressable asset name and the "Laws, rumors and tones" link (see **Inline
  text**), and the "?" marks (see **Help marks**).
- The panes are tabs below 744px and columns above it (see **Layout widths**).
  Which pane you picked is kept only for the visit and is never a history entry,
  so Back leaves the table; only sheets are dismissed by Back.
- Wide content scrolls inside its own container — the page never scrolls
  horizontally.
- Disabled-but-tappable: prefer `aria-disabled` + an explanation on tap
  over `disabled`, so mobile users can discover *why* (see Make Demands
  eligibility).
- **A chevron down expands here; a chevron right takes you somewhere.** The mark
  on the right of a row states what tapping it does
  (`adr/LOBBY_AND_CHECKLIST_PLAN.md` D1, reworked in Round 7, 2026-11-25):

  | mark | meaning | examples |
  |---|---|---|
  | `⌄` caret: a chevron pointing down, flipping up (a 180° turn) when open | expands in place | notifications, a finished line's detail, a folded plan in the chat |
  | `›` arrow: a chevron pointing right | opens a panel elsewhere | the Help panel (the lobby's rules row, which keeps the "?"), tones, a Public Record line, a war |
  | none | nothing to do | a completed item |

  Tones are the case that produced the rule: they live in a sheet, so there
  is nothing to inline and a caret would be a lie. Both marks are one stroked
  chevron (`M6 9l6 6 6-6` for the caret, rotated for the arrow's `›`), so they
  differ by direction alone: down and up mean *here*, right means
  *elsewhere*. The first caret was a filled triangle that turned right when
  shut, which pointed the way `›` does and blurred the two. Both are **20px in
  secondary text**, because the mark is the only thing that says a row can be
  pressed. They are drawn by `shared/RowMark.svelte` (from paths, not typed
  characters, which came from a different font on every platform).
  `shared/ChecklistRow.svelte` picks the mark from its `action` prop, so use
  it rather than hand-rolling a row. A tappable row has **no box**: it is a
  44px line marked by its caret or arrow, with a thin rule beneath (see
  Recipes).

- **A disclosure is a row, alone or in a list, with no box and no fill** (at
  rest or open). Its closing line sits under the row while it is shut and
  **moves under the revealed content when it opens**, so the line is what marks
  where the open content ends. A lone disclosure is a list of one row. The
  recipe is `.disclosure` / `.has-body` / `.disclosure-body` in `tapRow.css`
  (`ChecklistRow`, `HelpDisclosure`, `FinishedStep`, a folded span in the chat,
  the Prologue's category rows, a claim's steps and the profile's Archived group
  all use it). Nothing changes
  fill on open; the hover lift and the focus ring stay. A boxed **game piece**
  that expands (an asset card, a Prologue tile) keeps its box: the piece is the
  box, and its caret is the same mark. A control that opens a floating menu (the
  chat's "Speaking as" picker) is a box with a caret, not a disclosure row.

  **Roles are named, not worn.** A player's role never rides on their seat as
  a title — the roster carries identity and state (colour, **You**, online,
  waiting-on) and nothing else. Say the role in the sentence where it has a
  consequence instead: the lobby's who-line ("Waiting on alice") and the ending vote's tie-break ("If the vote ties,
  alice's side wins"). The facilitator tag was removed from `TableRoster` on
  2026-08-16 under this rule — `is_facilitator` gates exactly one visible
  control (Start Prologue) and breaks ending-vote ties, both of which already
  name the person, and the word is defined nowhere in `HelpContent`. A badge
  that repeats a fact the prose already carries, in a vocabulary the app never
  teaches, is noise on every screen it appears on.

  An item offered on two screens keeps **one leading glyph on both** — the
  lobby's "Adjust the tone of the game" and the closing stage's "Tones — last
  chance" are the same item at different urgencies, so the flag is a
  component (`FlagGlyph.svelte`, beside `HelpGlyph`/`CrownGlyph`) rather than
  a path drawn twice. Urgency lives in the row's `tone` and its copy, never
  in the mark.

## Shared components

Reuse before writing new CSS — these live in
`frontend/src/lib/components/shared/`:

| file | what it is |
|---|---|
| `actionButton.css` | **the** button: main (a deep-gold fill), secondary (a deep-gold outline), greyed out; and the step's button row (`.step-actions`); see Recipes. `buttonVariantGuard.test.ts` fails any `.action-btn` with no variant |
| `chip.css` + `Chip.svelte` | **the** chip: a fully rounded control for choosing among a few things. Selected = 2px bright gold border and bright gold text, no fill |
| `optionCard.css` + `OptionCard.svelte` | **the** option card: one choice as a full-width row with a title, a sentence and optionally a level. A control, so the neutral control border. Selected = 2px bright gold border, no fill, and a tick. Locked = a hairline and faint words, with the reason under the sentence |
| `checkbox.css` + `Checkbox.svelte` | **the** checkbox: the asset card's drawn box (24px, control border, a gold border and tick when ticked) with the words beside it and an optional explanation under them, in a tap row. There are no plain browser checkboxes; a test fails on one |
| `tapRow.css` | **the** tappable row: a 44px line with a rule beneath, no box |
| `RowMark.svelte` | the caret (a chevron down that flips up: expands in place) and the arrow (a chevron right: opens elsewhere) at the end of a tappable row, 20px in secondary text |
| `Notice.svelte` | **the** notice: a mark and coloured text, no box or tint |
| `PlayerShape.svelte` | a player's shape in their colour: the five seat shapes, 12px and up |
| `ClockMark.svelte` | the waiting glyph: bright gold for you, secondary for anyone else the game waits on |
| `BarbuteMark.svelte` | war's mark, in war red |
| `ToneMark.svelte` | the four marks a notice wears (a warning triangle, a danger octagon, a success tick, an info "i"), drawn once. `Notice` takes its default mark from it; so does anything else that needs a tone's mark, including the tick in a selected card's checkbox |
| `FloorMark.svelte` | the floor arrow: an up arrow standing on a line, "from here up". It marks a Tones tile someone else holds (you can raise it further and come back down to it, never below), and the key's line that explains it. Colour is inherited (white on the tone fills) |
| `StarMark.svelte` | the main character's star: solid for the main character, an outline for the control that makes one. `★` means only this, and no player's shape is ever a star |
| `DieMark.svelte` | the die, in place of the 🎲 emoji; the Refresh heading's mark on the plan page, and the mark of a refresh line in the log (`LogMark` `roll`) |
| `NewDot.svelte` | the blue "new since you looked" dot: inline beside words, or `corner` on a door's label |
| `CornerMark.svelte` | the notification mark on a label's top-right corner: the red badge (`act`, needs you) or the blue dot (`new`). The one placement the chip, the tabs and the sub-tabs share |
| `subHeading.css` | the sub-heading: a small deep-gold label, 12px uppercase letter-spaced, that names one part of a screen or step ("The table", "Token pools"). One recipe; a screen's one 18px heading is the table page's |
| `choicePip.css` | the prologue choice pip: a tile in miniature (12 by 8, a piece's corner), deep gold while held and hollow once spent, with two homes (the status line ↔ the category header). Never round: a filled circle is a status dot |
| `cornerBadge.css` | corner count badge on a glyph that is itself a count of secrets |
| `jumpPulse.css` | the "you landed here" accent flash after the app scrolls the reader somewhere (chat jump, prologue ranking jump). Carries its own reduced-motion guard |
| `marginaliaTile.css` | **the** marginalia tile (`.m-tile`): a game piece, with the warm border, the piece corner and the raised surface. Torn is a line through faint words with a red line; an empty slot is a dashed outline |
| `modalShell.css` | the sheet's scrim, close button and title, and the full-screen sheet variant; see Recipes |
| `rankStrip.css` | the Power / Knowledge / Esteem rank strip at the top of a retinue: a line above and a line below, no box (a box marks a thing you can touch) |
| `cardLines.css` | the lines inside an open asset card (a note, "+ Add a marginalia", a secret, the foot row): text, never boxes, 44px when pressed. Shared because the retinue hands the card some of its lines as snippets. A "+" held back for a reason (`.card-line.add.blocked`, the room kept on a card asset in the Prologue) is the disabled look with its reason always in view as the line's words: faint, `aria-disabled`, nothing to press |
| `statusText.css` | caption and error text (`.muted-text`, `.error-text`) and **the** status word (`.status-word`: small capitals in a colour, never a chip) |
| `trackCode.css` | the prologue ranking track as three letters (`POW`/`KNO`/`EST`, and `ANY`), as plain small capitals with no box; `.take` is the take blue. **The** way a track reaches the screen in a tight slot. Read the letters from `choosing.ts`'s `trackCode()`, never a literal |
| `ChecklistRow.svelte` | **the** checklist/disclosure row: glyph · title+subtitle · state word · caret-or-arrow, with an optional body. A `tapRow.css` row, so no box. Used by the lobby's *While you wait* and the prologue's closing stage; `action` picks the affordance (see the caret rule above); every live row carries a `glyph` (the demos in the styleguide route are the only glyphless ones) |
| `TableRoster.svelte` | who's at the table, as plain lines: the seat's shape, **You** for the current player, a clock on whoever the game waits on (bright gold on you), an arrow when the row is tappable — and no role tags, see **Roles are named, not worn** below. Caller owns the heading, the count and per-row `trailing` content |
| `ErrorText.svelte` | **the** way an error reaches the screen — see **Errors** below |
| `HelpDisclosure.svelte` | **the** explainer row: the deep-gold "?" at the start, the title in main text, a caret, and the body below. A `ChecklistRow` with the help glyph. "What can happen?", the Prologue's help rows, the scene-setup help, and the Shake-Up intro are all this one component — see **Local help** below |
| `PlayerChipPicture.svelte` | a picture of a player-row chip (shape and name, no marks), for Help's sentence that a retinue opens from the player's name. A span, not a control: no pointer, read as an image. The Prologue's help pictures the viewer's own seat; Help pictures its made-up "You" |
| `EyeMark.svelte` | the secret's eye: open for one you can read, struck for those hidden from you. The asset card's corner count and the peek share it |
| `InControl.svelte` | wraps a control's contents so an asset's name inside stays plain (see **Inline text**) |
| `PieceNumber.svelte` | one number on a game piece's numbered line: faint, the large figure that matters (orange, or white for a cost nobody is moving), or ringed. The difficulty piece and the Shake-Up's cost line both draw their figures with it |
| `CostLine.svelte` | the Shake-Up's cost line (a live round, a finished round, the spender's pay line): a 1px track, numbered stops, solid/dashed arrows, the spender's pips over each stop she'd pay and CAN'T AFFORD. All HTML positioned by `calc()`, so it follows the column. Its `data-*` attributes state what is drawn, and tests read them (`lineTestKit.ts`) |
| `TokenPips.svelte` | a row of token pips per player: full, held (gold ring), going (hollow), spent (faint), unknown (dotted: another player's unspent token while a round is sealed). The order never mixes; "You" on the screen player's own row |
| `doneButton.css` | the done button (`.action-btn.done-btn.active`): a green outline with green words and ✓, no fill. The Prologue's closing stage and track, the Shake-Up's picked reactor and the dice roll share it, including its `:hover`, which the primary button's hover rule would otherwise turn gold |
| `StandingsRecap.svelte` | how the table stands: the track board, a row per player (assets counted by type, a › to their retinue) and Laws and Rumors as two › rows side by side. Takes the board and the players as data and assumes nothing about the Prologue: the closing stage draws it under "I'm ready", the end screen draws it as "Final standings" |
| `components/table/*` | **the table page's frame** (a folder, not one piece): `TableTitleBar` (Home, the title, Help), `PlayerRow` (a shape and a name per player, with the clock, and the red badge on your own chip while an asset is at risk), `ConnectionNotice` (the strip that says the live connection is down; drawn at the very top of the screen by `+layout.svelte`, not inside the page), `ShellColumn` (a pane's column, which sheets cover), `PaneTabs` and `RecordTabs` (the tab bar and the Events / Laws / Rumors chips), `PaneName` and `PaneMarks` (a column's name and the corner mark it shares with its tab: the red badge on Play, the blue dot on Chat and Public Record), and `TonesSheet`. Which panes show, which tabs and which marks are pure functions in `panes.ts` |
| `LogMark.svelte`† | the house SVG marks (13 chat-log families + `chat`, `clock`, `war`, `written`); also the ranking mark on the Public Record, the mobile chat bar's icon, and the closing stage's at-risk row — see **Log marks** below. The newer marks have a component of their own that adds the size, colour rule and label |

† `LogMark.svelte` lives in `components/`, not `shared/` — the name
undersells it, since it is reused outside the chat feed.

Plus `plans/shared/` (Buffet, DifficultyPiece (the RANK and DIFFICULTY lines every plan that rolls shows, with the ring and bracket when something moves the difficulty; its player chip is `shared/RankChip.svelte`, the one way to show a player's rank, and the target pickers are `plans/DifficultyList.svelte`: the whole row a button, the chosen row opens to the piece), EndsNote: the one sentence under a submit
that ends a plan or sub-flow; show it only in states where it is true, and CompleteButton: the
press that completes a plan, with its busy label and error line, so every Complete reads and
fails the same way) for plan flows and
`HelpContent` for the ?-panel help.

### Recipes

The shared pieces above, as one list of rules. The files' header comments say
more; `/dev/styleguide` shows every state.

- **Buttons** (`actionButton.css`, `doneButton.css`). Five looks, and every square
  button is one of them. **Filled is the step's next move; an outline is anything
  else you can press** (owner, 2026-12-04).
  1. **Main**: a deep-gold fill with dark ink. One per step, the only filled button.
  2. **Secondary**: no fill, a 1px deep-gold border (`--color-accent`), deep-gold
     words (`--color-text-gold`). Pass, Skip vote,
     Cancel, Edit. Hover lightens the border to `--color-accent-hover`. It is
     deliberately not a field's box: a text field and an option card keep the
     raised fill and the neutral control border, so a gold outline reads as a
     button and nothing else. Your own picks keep their 2px bright-gold frame,
     brighter and thicker.
  3. **Greyed out**: a button that can't be pressed yet. Raised-twice surface,
     faint text, no border, never an opacity of its own (a watcher's copy is faded as a whole, below). That is how Send reads before there is
     text, and Join before there is a code. A watcher's copy draws its buttons as the actor sees them, so a
     button is greyed out in a copy only if it is on the actor's own screen. Use `aria-disabled="true"` where
     a tap should say why.
  4. **Done**: done, but you can still change it. `.done-btn.active` on an
     `.action-btn`: no fill, a 1px `--color-success` border, the words and the ✓
     in the same green, written "Ready ✓ (tap to undo)" (or what a tap does).
     Quieter than a filled button on purpose, so it reads as a state you can
     change, not the next move. Gold outline is a way out; green outline is
     changing what you've done.
  5. **Submitted** (`.action-btn.submitted`): greyed out with a green tick. Done
     for good, nothing to change.

  A button with no variant is a bug: the browser draws its own light-grey one.
  44px tall at least; the corner is `--radius-control`. There is no smaller
  button: the touch floor has no exceptions.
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
  `<span role="checkbox">` inside its header button, which can't hold an input, and shares only
  the look (`.check-box`). Which control:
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
- **A Play step's final main button is centred** (owner, 2026-12-12). `.play-steps` is the Play
  pane's one container (`routes/table/[id]`), and `actionButton.css` centres a main button inside
  it, so a step's markup asks for nothing. It centres with auto side margins, which is why a
  full-width button there sets `width: 100%`, never `align-self: stretch`. It keeps its place
  when it is not the step's last word:
  - **beside another button**: a main button and its way out are a row, and rows stay as they are
    (`.step-actions`, and the hand-made rows such as `.form-actions` with two buttons). "Beside"
    is judged by the markup, not by where things land on screen: a main button with any sibling
    `.action-btn` counts as a row. So buttons written as siblings in a column don't centre, and a
    row that wraps onto two lines stays at the left;
  - **above another main button**: it finishes only its own part. When Seek Answers' picks, or the
    Spread Rumors or Propaganda follow-ups, stack as separate forms (`.plan-form`,
    `.choices-section`), the earlier ones stay and the bottom one is centred. A later part that
    draws its button only once something is picked says so with `data-step-part` (the festivity's
    Mar), so the button above it doesn't move on the pick.

  Only main buttons move: a secondary button, alone or not, stays where it is. The sheets are not
  Play steps and keep their buttons at the left (most are drawn on `<body>`; the claim sheet is
  `.modal-sheet`). A centred button can reach under the "Laws, rumors and tones" link of the field
  above, at either end (see **Inline text**).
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
  its title), never as a coloured edge; gold alone says "picked". A card that can't be picked drops to
  the neutral hairline and faint text; nothing fades with opacity, which would take words under the
  contrast floor. The **at-risk** count and caret go red on your own cards only, in the retinue and in every picker
  (see the Colour section), and the retinue says it in words as a danger notice. A marginalia tile (`.m-tile`) is a piece too; the retinue no longer
  draws them (the Shake-Up's note tile does). See the "Game pieces" section of `/dev/styleguide`.
- **Notices** (`Notice.svelte`). A mark and coloured text, like a log line. A
  notice inside the game sits inside a step, so it is a group and gets no box or
  tint. Pass a house mark of the noun as `mark` when one fits better than the
  tone's default. The two strips about the app, not the game, are the exception:
  they stand on the raised grey (`--color-surface`, "raised" meaning the layer
  above the panes), at the very top of the screen, in `+layout.svelte`. The
  **connection warning** (`table/ConnectionNotice.svelte`) comes first: a warning
  `Notice` with a "Try now" button, shown while the table's live connection is
  down. It is at the top because a dropped connection is about the whole app
  rather than one pane, and under the player row it implied the chips were still
  live. "Try now" is always live (no "Trying…" state): "Reconnecting…" already
  says an attempt is running. The **update banner** (`UpdateBanner.svelte`) is
  under it. A 1px `--color-border` line separates the two and closes the last.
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
  Help, and what lies under it stays as it was.
- **Help marks** (`HelpMark.svelte`). A small "?" beside an idea that opens Help
  at the tab that explains it: the house `HelpGlyph` at 16px in deep gold, with
  an `aria-label` naming the topic ("Help: assets"). Its tap box fills the space
  between its neighbours, never under 44px wide or 24px tall, covering no other
  control, the glyph centred in it: 44×44 where the row has room (the choosing
  screen's line, a retinue's title, the Rankings sheet's title), 56×28 and 56×24 where it sits between two controls (the
  asset form's marginalia label, an open card's MARGINALIA heading). The box hangs
  out of the row, so adding a mark never changes a row's height. Five places have
  one: "Claim one tile from any category." (Rankings), the Rankings sheet's title in
  every phase (Rankings), the asset form's marginalia
  label whatever its words (Assets), an open retinue card's MARGINALIA heading
  (Assets, with the count "1/4" beside it) and your own retinue's title (Assets; another player's has none, where it would push their presence onto a second line).
- **Marks** (`PlayerShape`, `ClockMark`, `BarbuteMark`, `DieMark`, `NewDot`,
  `CornerMark`). One component each, so a mark is drawn once. The clock, barbute
  and die are `LogMark` families that the component wraps. The new dot means "new
  since you looked" everywhere, and is blue (`--color-highlight`), the colour of
  Mail's unread dot; it is deliberately not gold, which says whose something is
  (bright gold means you). Its counterpart, the red badge, means "needs you" (see
  "Marks: a red badge for what needs you"). Both lay themselves on a label's
  top-right corner through `CornerMark`.
- **Focus** is always `outline: 2px solid var(--color-you)`, offset from the
  edge (inside it for a row).

### Play steps

The Play pane reads as the steps of whatever is happening, in order. Finished
steps are one line each; only the open step is expanded, and it starts with a
heading that states the current ask. Nobody presses a plan as a whole, so it has
no box and no tint: it is a run of lines, a heading and some space. The pieces,
all on `/dev/styleguide` under "Play steps":

| piece | what it is |
|---|---|
| `shared/StepHeading.svelte` | the open step's heading, in two lines: the **step alone**, capitalised, in deep gold at heading size, under a **who-line** at 14px. The one place the ask is stated in words |
| `lib/stepHeading.ts` | the wording, pure and tested. It reads the same derivation as the clocks on the player row (`lib/waitingOn.ts`), so the two can't disagree |
| `plans/shared/SetPiece.svelte`, `plans/shared/QuotedText.svelte` | the two centred pieces of an open step: the set piece (two named pieces face to face) and the player-written text the step is about. Both are described below |
| `lib/plans/stepLabel.ts`, `lib/plans/stepLabels/*` | what each plan calls the step it is on: one pure function per plan, registered in `plans/registry.ts` and read by `waitingOn.ts` through the row state's `plan_id`. The server knows only that a plan is resolving; the plan's own data says which step. A plan that can't tell says "the next step" |
| `plans/shared/FinishedStep.svelte` | a step that is over, **always as one line** with its mark; it never wraps. A line that does not fit is cut with an ellipsis and opens on tap, in place, to the whole text (the row stops cutting and wraps; then its `detail` opens beneath, if any); one that fits and has nothing more to say presses nothing. A pressable line is a disclosure row: the caret flips and the closing line moves under what opened. Whether it is cut is measured where it renders, so a line can be a button on a phone and plain on a desktop |
| `plans/shared/DieTile.svelte` | one die: a 44px game piece whose edge is its owner's colour. The die mark before it is rolled, its face after; cancelled and repeated dice are dashed, never faded. With `status` (the duel's bouts only) it is the 32px tile whose edge is its state, and `call` puts a `CallArrow` in place of the face |
| `plans/SimultaneousRevealInput.svelte`, `plans/RevealedFaces.svelte` | a die-face reveal (Liaise's delay and parting, Make War's delay). The picker's faces are `Chip`s in the SHAPE of a die tile (`--size-tap` square, `--radius-piece`, the numeral at body size, weight 600), not a `DieTile` inside a chip: that is wider than the tile, and six no longer fit one row at 375px. They carry no player colour (a choice is no one's die yet). Revealing no die is not a face: the parting adds a separate "Part ways" text chip under the dice (0 on the wire). Once revealed, each face is a real `DieTile` edged in its player's colour, and a part-ways is the words "parted ways" with no tile. No pips anywhere but `DieMark` |
| `shared/CallArrow.svelte` | the up or down arrow of a bout's call, drawn as SVG: on the opener's die, before its word, and in the sentence "hal calls ↑ higher with …" |
| `plans/shared/stepFrame.ts` | the context `PlanPanel` gives the plan's card, so the roll slots in between the finished steps and the open one |
| `plans/shared/CompleteButton.svelte` | **the** press that completes a plan (the preparer's Complete, or a Chronicle Histories actor's `Wrap the scene`): one busy flag (the label reads `…` while the call is out), and a failure lands in the panel's error line. Takes `label` and `disabled`; nothing else copies the busy-and-error wrapper |
| `plans/shared/headingSlot.ts` | who draws the heading. The page draws it at the top by default, so no state is left without one; a card, the preparation step or an open roll **claims** it while it draws it in its own open step |
| `lib/rollDraft.svelte.ts` | the side and the dice a player has picked on the open roll but not sent, keyed by roll, so they survive the roll moving between the page and a plan's card |
| `plans/ResolvingCard.svelte` | the plan's frame. All twelve panels wrap their body in it |

**The order is decided once**, in `ResolvingCard`: who prepared the plan, what
they wrote, the roll (open it is the open step and carries the heading; resolved
it is one finished line that opens to show the dice), then the heading, then the
panel's own body. A panel never draws its own heading, box or "Resolving" badge.

**The step heading is two lines** (Round 6). The line above is the **who-line**, at 14px: **"Your move"**
in bright gold when the game waits on you (the nudge, so it takes the colour that means you;
the heading itself stays deep gold), or faint **"Waiting on"** followed by each owed player's
shape and name in their colour. At most two names, then "and others". When you are one of
several owed it names one other, then "and others": **"Your move · also ◆ alice and others"**
(one name only, so the line fits 375px; owner ruling, 2026-12-11). Under it, the heading is
the step label alone: **"Aid or interfere"**. It reads aloud as "Waiting on alice and bob.
The delay reveal." A heading has to be readable at a glance, and a long "Waiting on alice, bob
and 2 others — aid or interfere" wrapped to two lines.

**A step's label** (`stepLabel` in `waitingOn.ts`; a plan's own steps come from its function in
`lib/plans/stepLabels/`) is a lower-case phrase that names the step; the heading capitalises
it. It never has to finish a sentence, so it can say anything a step could be called, but it
still never speaks to the reader ("what have you learned?" fails for a watcher, since every
viewer reads the same words), and never names the plan: the title bar and the first finished
line already do. When several things are owed at once and no one of them is the step, it
names what they share ("carry out the picks").

**Say it once.** The who-line says who the game is waiting on and the heading says what for,
and the roll is a step with its own heading, so a panel prints no "otto is resolving…", "Dice
roll in progress…" or "Waiting for otto to …" under it, and a sub-step's title that is the
heading's own words ("Enact the law", "Things We Share") is left out. A line that says more
than the heading does (it names the asset: "Asking sol to give up Dame Orr") stays. A role is
said once, beside the name ("alice · signatory"); a picker's label names what it lists and
never repeats the sentence above it. `plans/headingSaysIt.test.ts` holds the first two.

**Sub-headings and labels.** A sub-heading names one part of the step: **12px, uppercase,
letter-spaced, deep gold** (`.choices-header`). It is named once, with no colon, question mark,
count or separator ("The decree", not "Proposed decree being debated:"); a count is a plain
sentence under it ("2 remaining."). The sentences under it stay at body size, because
players read them to act. A **field's prompt is a label, not a heading**: 14px, secondary
(`.picker-label`, or the label `FormField` and `CardPicker` print, with no colon added). Sub-steps
are separated by space and these labels, never by a rule. `plans/subHeadings.test.ts` fails a
sub-heading written the old way.

**A set piece** stages the moment the game brings two named pieces face to face: Clandestinely
Liaise's meeting and Propose Duel's pairing (`plans/shared/SetPiece.svelte`). It is centred: the
scene in quotes at body size, each player's name in their colour, the peers in italic deep gold at
18px (`<AssetName setPiece>`), the connector ("meets", "faces") a small faint uppercase label,
and 24px around it. It bends three rules on purpose (centring is otherwise for structural
boundaries, deep gold for headings, 18px for the step heading), which is why it stays rare. It
carries no difficulty line: the difficulty piece shows that. Make War's declaration and Make Introductions'
newcomer are candidates, not built.

**A set piece shows in its own step only.** Later steps carry what it settled as plain text in the
finished line of the step that settled it, drawn by `ResolvingCard` (its `finished` snippet): Propose
Duel's bouts and final roll show "Stakes set: alice's *Ser Ott* faces bob's *Dame Orr*" among the
finished lines (names through `<PlayerName>` and `<AssetName>`, no set-piece styling). Finished
lines are where what an earlier step settled is carried (owner ruling, 2026-11-25).

**Player-written text the step is about is centred** (`plans/shared/QuotedText.svelte`): the
decree in debate, the rumor, the law being written, and Make War's casus belli ("alice's casus belli": it is what every step of the war is about, for as long as it lasts, so it is never a finished line). A small deep-gold label names it and the
player, whose name is in their colour ("alice proposes", "The rumor"); under it the words are
16px main text in their own quotation marks, at most 320px wide. A finished step keeps it to one
line; text being typed stays left-aligned in its field.

**Finished lines sit above the open step's heading, never under it** (owner ruling, 2026-11-30). What an
open step is about goes in a quote (above); what it has settled goes in a finished line before the
heading. So Make Demands' draft draws no line per pick: its cards say what is taken, and "N of 4 picked"
keeps the count.

**What was fixed at preparation is in the preparation line**, drawn by `ResolvingCard` with its
`against` snippet: "bob prepared Make Demands against alice's Seek Answers (row 5)". It is a
finished line like the rest (one line, no wrap): at 375px it is cut with an ellipsis and opens on
tap to the whole of it. The open step carries no "Targeting:" or "vs" lead line of its own, and
still says everything a player needs to act.

**A finished step is always one line** (owner ruling, 2026-11-30): plans like the duel pile up five
or more of them, and a line each keeps them a list you can scan. A line that does not fit is cut
with an ellipsis and **opens on tap, in place**: the same row stops cutting and wraps to show the
whole text, and the `detail`, if there is one, opens beneath it. The words are drawn once: a second
copy in an opened body would show the first half twice and be read twice by a screen reader. (The
coordinator chose in place over a repeated body; the owner may overrule it.) A line that fits and has
nothing more to say presses nothing, so only the cut lines and the ones with a detail carry a
chevron. The cut is measured on the device (`lineFit.ts`, the text's `scrollWidth` against its
`clientWidth` as one line, re-checked on resize), not guessed from the length of the words. If the
window grows until an open line fits, it closes and becomes plain, and focus it held moves to the
line's own step. A caller therefore never passes a `detail` that only repeats its line: a long note is
one line that opens to itself, and a `detail` is for more than the line says (the dice of a roll,
the sentence a tie adds). `tests/e2e/finished_lines.spec.ts` holds the rule.

**A pending roll** splits its dice into **For** and **Against** (labelled only when
there is an Against), and a choice in it (aid or interfere, easier or harder) is a
chip with no meaning colour. The one main button names what it commits ("Commit aid",
"Commit and roll"), and the way through with nothing committed is "Pass" (the roller's
is "Roll").

**A watcher's copy is muted as a whole, by one switch.** See "A watcher's copy" under
Text. `.resolve-mirror` still blocks pointer events and leaves each control's own disabled
look to say "not yours"; the mute (30% grey, 80% opacity) comes from the switch on the step's
container, never from a panel's own styles.

**Groups in a step.** With no boxes, a group is a group because of the space around it, so
the gap between groups has to be visibly bigger than the gap between a group's own lines:
**24px (`--space-5`) between groups, 12px (`--space-3`) inside one.** `ResolvingCard` puts the
panel's body in a `.step-groups` column once, so every panel's groups are 24px apart; the
frame's own parts (the finished lines, the roll, the heading) keep the frame's 12px. A panel
that nests groups inside one of its own (the festivity's body, the duel's setup, the demand
overlay) wraps them in `.step-groups` too. A line that belongs to a group goes inside it: a
line left outside, next to the group it belongs to, now sits 24px away from it.

**What a player presses in a step is a shared piece:** a choice among a few words is a `Chip`
(`PlayerChips` is a row of them, each a player's shape and their name in their colour: the
colour is on the name, never on the chip); an option with a sentence is an `OptionCard`; the
buttons are `.action-btn`s in a `.step-actions` row; a warning is a `Notice`. `planPanel.css`
holds what is left: the frame, the groups, the forms and the preparation rows, and
`plans/sharedRecipes.test.ts` fails on a panel that writes one of these out again.

### The war band

A war goes on across rows after its plan has resolved, so each war that is planned or
under way has a one-line **band** at the top of Play, above the open step's heading.
Pressing it opens that war's panel as a sheet over Play. The pieces are in `plans/war/`
and on `/dev/styleguide` under "The war band":

| piece | what it is |
|---|---|
| `WarBand.svelte` | the band: the barbute, the war's name in red, "under way" or "planned", and the arrow (it opens a sheet; the down-pointing caret expands in place). A 44px raised button with a red border and no red fill |
| `WarBands.svelte` | one band per live war, and the sheet the pressed one opens. The open sheet is kept as a plan id and cleared when its war leaves the list, so a war that ends under it closes it for good |
| `WarSheet.svelte` | the shell's sheet with a title in war's red and the barbute, a line on when the war began and what being in it costs, then the panel |
| `WarName.svelte` | the war's name as a plain label, where no band names it: the delay vote, a claim left by a war that has just ended, and each panel when two wars have a surrender claim open at once |
| `lib/warText.ts` | the wording, as pure tested functions: the war's name, each side's leader, the lede, the entry cost and the three choices |

**Names.** A war is "otto’s war on Wren": the declarer and the first player they named,
plus "and others" if there were more. Each side is called after its leader, so the
choices read "Join otto", "Join Wren" and "Stay out".

**Joining is a pick and then a commit**, as aid or interfere is. A chip picks, the cost
of that pick shows under the chips, and the single main button, labelled with what it
will do ("Join otto’s side"), sends it. The button is greyed out until something is
picked. The chips take no meaning colour, and the cost is ordinary secondary text. A
side's members are plain lines of shape and name.

**A war under way is joined only in the cost of battle, and joining is paying it** (owner,
2026-11-30). In that step the pick draws one payment per opponent ("How you pay against bob",
the cost step's own `BattleCostForm`, with no button of its own) and the one main button joins
and pays; there is no "joining, entry to pay" stage. At any other time the two Join chips are
greyed out (a disabled chip), Stay out stays live, and one line names the row it can next be done.
In the delay vote joining is free and has no payment.

**Controls on the sheet take the raised-twice fill**, since the sheet is itself a raised
surface (`WarSheet` sets this for the chips inside it; a secondary button has no fill to move).

**While a cost or a claim holds up the row** the war still takes over the play area, with
the band above. A sheet opened then does not repeat the payment form or the vote: it shows
the sides and a line saying to close the sheet and settle it in the play area.

### The styleguide

`/dev/styleguide` (`frontend/src/routes/dev/styleguide/`) shows every token and
every piece above, in each state, at any width. It is built to stay true:

- It imports the **real components and stylesheets**, never copies, so a
  restyled piece restyles the page.
- Every token value and contrast ratio is **measured from the browser** at
  render time. `tokens.ts` holds only names and one-line jobs, and
  `styleguide.test.ts` fails if a text, gap or radius token exists in `app.css`
  but not on the page, or the reverse.
- It ships to the live site but **nothing links to it** (a test enforces that),
  it carries a `noindex` meta tag, and it holds no game data or rule text.

When you add a shared piece, add it to the page in the same PR. Hover and focus
can't be frozen in a still, so they are described in a caption; tab or hover to
see them.

### Local help

Two help surfaces, two jobs. `HelpContent` (the global **?** panel) teaches **the game** — read once,
browsed later. `shared/HelpDisclosure.svelte` teaches **one step**, sitting on the play
screen right above the control it is about, collapsed by default.

Reach for a disclosure when a step needs rules a new player can't infer from
the controls, and those rules would otherwise push the controls themselves
off the first screen. Live in two places today: the prologue's choosing step
(`prologue/PrologueHelp.svelte`) and scene setup.

`HelpDisclosure` is a `ChecklistRow` (`action="expand"`, `glyph="help"`), so the
row, its caret, the closing line that moves under the body and the lack of any
box or fill are the shared recipe, drawn once. **Every explainer is this one
component**: the "?" in deep gold says "how this works" before the words are
read, and matches the Help button's "?". Its title is main text (the lobby
primer's gold title went in Round 7; the "?" says it now). The "?" marks an
explainer: a `HelpDisclosure`, or a navigate row that opens the Help panel (the
lobby's "Skim the basic rules"). A disclosure that is not an explainer keeps its
own kind glyph, or none; a test fails if a row asks `ChecklistRow` for the "?"
directly, bar those two. `Buffet` ("What can happen?") wraps
it. Change the recipe in `tapRow.css` or `RowMark`, which every row uses.

The lobby does not inline the whole-game help: its "Skim the basic rules" row is
a `ChecklistRow` with `action="navigate"` that opens the same sheet as the header
"?" (`openHelp()` in `#lib/helpPanel.svelte`), its subtitle saying where Help
lives. An arrow, because it opens a panel elsewhere.

- **Give it a unique `id`.** It's the `aria-controls` target and two
  disclosures can be mounted at once.
- **Title it as the question the player would ask** — "How the rankings
  work", not "Rankings".
- **The body is your markup, so style it yourself.** The component only owns
  the frame and the body's flow (a flex column with a gap, and `margin: 0` on
  your paragraphs). It cannot reach your prose otherwise: the body carries
  the *caller's* scope class.
- **Don't restate the panel below it.** A disclosure that repeats the
  control's own copy just makes the reader check twice.
- **Show it to watchers too** — don't gate it on whose turn it is (owner
  ruling, 2026-08-09). The best moment to learn how a step works is while
  someone else takes it, with nothing to fill in and no turn to lose. That
  means writing copy the whole table can read: a body that only ever says
  "you decide…" about controls a watcher can't touch is a sign the copy
  needs widening, not that the panel needs hiding. Where a screen mirrors
  someone else's controls (scene setup's read-only form), the disclosure is
  not disabled along with them — it is the one thing there a watcher can
  still operate.

### Scenes

Scene setup (`SceneSetupForm.svelte`) and the scene's panel (`SceneDetailsPanel.svelte`)
are the Play pane's two scene steps. They were never mocked up, so they apply the rules
above as written; the questions those rules left open are in `docs/work/questions/`. The page
draws the step's heading above both ("Your move" or "Waiting on otto" over "Set the scene", "The
scene"), so neither draws one.

- **A small heading, then words, not a panel.** Scene idea, Where, When, Who else is here, The
  situation, At, With and For the Public Record are each the step sub-heading (`.choices-header`
  from `planPanel.css`: 12px, capitals, letter-spaced, deep gold; see "Play steps") with the
  group's content under it. Neither scene file restyles it. A field's own prompt, where one is
  written, is the 14px secondary label (`.picker-label`); the scene's fields carry theirs as an
  `aria-label` and a placeholder, so none is drawn. There is no box, wash or rule around any of
  it; the step gap (16px) separates the groups and 8px separates a sub-heading from what it heads.
- **Controls come from the recipes.** The six durations are compact `Chip`s (three to a line
  on a phone, wrapping without a width query); a place and a time can also be typed, in
  a 44px field on the raised surface with the control border and 16px type. A typed place
  and a picked holding are alternatives, as are a typed time and a chip: choosing one clears
  the other, and the picked card or chip is the only thing that wears the selected border.
  Holdings and peers are the shared asset cards. A scene's one main button is "Begin Scene"
  (greyed until a place, a time and a situation are chosen) or, for the focus player, "End Scene"
  (greyed until the Public Record has its line). A peer is never claimed here: see the chat's
  speaker list, below.
- **The started scene is a sentence of cards, centred** (`SceneDetailsPanel.svelte`): the time
  (*Days later*, or "Meanwhile" for Simultaneous, or the typed note as written) in deep gold
  italic at the step heading's size (`--text-heading`; the owner ruled that the scale gains no step), then AT and
  the place's card (a typed place has no card: its name, plain, since italics mean an asset), WITH and the cards of those present (the focus
  player's main character first), then the setter's line and the situation, which are
  `plans/shared/QuotedText.svelte` ("ALICE SETS THE SCENE", the name in their colour). Each card
  says "Played by …", or "Not claimed in chat yet" for a peer nobody plays. A scene with no
  situation (one begun before it was asked for) draws no setter line; if it has the prompt it was
  set with, that stands in the situation's place, centred the same way ("THE PROMPT"). The
  time's italic is the one italic that is not an asset's name, by the owner's ruling
  (`inlineText.test.ts` lists it).
- **Ending a scene writes its line on the Public Record.** For the focus player, in a section of
  its own (ending is a different act from setting up, not a sub-step of it): the heading "For the
  Public Record" centred between two hairlines, the plan sheet's track heading (`.track-name` in
  `planPanel.css`, reused as it is), set off by the 24px gap between larger parts; then a text field "What happened, in a line?" (one line tall,
  growing as it wraps, at most 75 characters with the house `CharCounter`); End Scene stays
  greyed out until it has text; the field is at least a tap target (44px) tall. The Public Record
  shows that line on up to two lines (14px) and cuts it, and the chat folds the finished scene to
  it under its title card, with "· N messages" after it.
- **The chat's scene is a title card** (`chat/SpanHeader.svelte` with an `eyebrow`): the time in
  12px capitals over the place's name (an `<AssetName>` for a holding, plain for a typed place; "Meanwhile"
  for Simultaneous, as in Play); then the situation as the scene's
  first words (16px, no speaker, no mark; drawn only here, from the `scene.started` post), then
  "With …" and the posts. A scene with no situation has the same card and no opening; an old
  scene's stored prompt keeps the place it always had under the card.
- **A peer is claimed in the speaker list** (`ChatPanel.svelte`): the list gains a part headed
  CLAIM AND SPEAK AS holding the peers nobody plays (not shown to the focus player, who can't
  claim). A pick claims at once and switches the box to that peer; nothing changes before the
  server says yes, and a refusal shows as the chat's error line.
- **Watchers see the same screen, in the faded copy.** The started scene's panel is drawn for
  everyone but the focus player as a copy of theirs: the same pieces in the same words, with the
  Public Record field empty and disabled and End Scene greyed out and doing nothing (the card
  disclosures still open). The setup form mirrors the focus player's
  draft with every control disabled, and each control draws its own disabled look; its heading
  and form sit in the watcher's-copy switch (Text above). The Begin Scene button is drawn, greyed
  out. The help row is not disabled.
- **The page scrolls them.** Neither panel is a scroller of its own, and neither pads
  itself beyond the space that keeps its last control off the tab bar.

### Pages outside a game

The landing and sign-in pages, the app frame, Help and the feedback form. Each
rule here applies the recipes above to a screen that has no game in it.

- **A form is a section, not a box.** The sign-in, reset and locked-out forms sit
  on the page with space between their parts. Only the controls in them are
  boxed (inputs, the chips and the buttons).
- **Log in and Sign up are two chips.** The one you're on wears the selected
  border, like any other choice.
- **Errors are a danger notice:** the danger mark beside the words, which is what
  `ErrorText` draws. A success that the user has just caused, such as a request
  sent or a password changed, is a success notice with `live` set.
- **A main button marks where we want the eye to go.** A screen may have more than
  one when more than one thing on it deserves the eye, each chosen for that reason
  (owner, 2026-12-04): Profile's Join and Send feedback; Help's Send feedback. The
  sign-in and reset pages each have one. A play step still has its one main button,
  the move it commits: this rule is about screens with separate jobs, not a second
  commit in a step.
- **Help's topics are chips** (`Chip` with `compact`), and its figures take no box.
  Each figure's space and caption set it apart.
- **Diagrams are drawn at their real size.** An SVG's font size counts in the
  drawing's own units, so a diagram scaled down from a larger drawing can't use
  the text tokens. Help's Public Record figure is drawn at its real size for that reason.
- **The landing title is the one `--text-display` user.** Its small word is half
  that size, written as `calc(var(--text-display) * 0.5)`, which the guard accepts.
- **The two strips about the app stand on the raised grey.** The connection
  warning and the update banner both take `--color-surface` (see "Notices").

### The lobby, the Shake-Up, the ending vote and the end

Four files (`phases/LobbyView`, `phases/ShakeUpView`, `phases/EndedView` and
`EndgameVotePanel`) were built to the Round 8 boards from the pieces above, so
they hold almost no recipes of their own. What they decide:

- **One heading per screen, and the page draws it.** The who-line and the step
  heading above the play area come from the `waitingOn` state: "Gather the table"
  under "Waiting on 1 more player", then "Start the Prologue"; "Roll for tokens",
  "Spend a token", "React to the choice", "Pay or abandon the choice"; "How will the game
  end?" (the Main Event's own heading, above the vote); and "Final standings" with
  **no** who-line, because the game waits on nobody (`stepHeading` returns a heading
  with `alone` set when there is a step label and no one owed). Nothing inside draws
  a deep-gold 18px line of its own: the lobby's "The table" and "While you wait" and
  the Shake-Up's "Token pools", THE CHOICE, CHANGE THE COST and THE EXTRA COST are 12px sub-headings. A test fails an 18px heading in
  any of the four files.
- **Say it once.** Cover the title bar and the heading: the vote has no "Still
  waiting on" line, the Shake-Up no "Your tokens: N" (the pools show it) and the act
  track no step word.
- **The page's heading and its content share a left edge.** `.phase-heading` is 8px
  from the sides for every phase the page heads (lobby, Prologue, Shake-Up, end), and
  each of those views pads its content 8px, with 24px above the first block. The Main
  Event draws its own heading inside its own 8px padding, so the ending vote, which
  sits in it, has no side padding of its own and shares that heading's edge. That is
  the one screen gutter: see "Layout widths".
- **A screen is ordered by its decision.** The Shake-Up runs "About the Shake-Up" (shut), the
  act track, "What can happen?" (shut, even in the first act), then the step with its main button.
  The step's token rows: the roll lists the pools as counts; choosing and reacting draw TOKENS FOR
  <act> as pips, so the 1-token cost shows as a going pip on the chooser's row. The lobby's one sentence and its buttons
  come before the table and the optional things.
- **Steps are set out by their gaps.** The open spend, the announce form, the ending
  vote and the standings have no outline and no fill. Sections sit 24px apart and a
  section's own parts 8–12px. An outline appears only on what can be pressed
  (buttons, chips, an input) and on game pieces (asset cards, a
  note to tear).
- **A vote is chips.** The ending's two endings and the Shake-Up's options and
  titles are `<Chip>`s; the one picked is the bright gold border and nothing
  else. A choice that needs a paragraph keeps the chip short and puts the
  paragraph under it as plain text, tied to the chip with `aria-describedby`
  (the ending vote), because a chip with three lines in it stops being a pill.
- **A note to tear is a piece you pick.** Choosing a marginalia to break is the
  game-piece selected state on an `.m-tile` button: the bright gold border (the
  second pixel an inset shadow, so picking never moves it) and the success tick
  in bright gold.
- **Buttons that act on the spot have no main one.** Raise, Lower and Let it
  stand each do their work when pressed, so all three are secondary buttons on one
  line, stretched to one height. Their labels never change (a pressed "Let it stand" greys
  instead of becoming "You let it stand", which wraps at 109px and grows the row). The
  main button is for the step's committing action (Announce, Commit, Pay, or
  Abandon when it is the only way on). The Lower button at the cost floor is
  `aria-disabled`, which greys it and leaves it pressable to say why. **What a reaction
  costs is said once, above the buttons:** each token a reactor spends moves the cost by
  one (ADR-008 §1: any number of tokens, one step each, none refunded), so the choice's
  price is stated before the choice. The announce line says the same ("each raising or
  lowering the cost by one"), not "by one" alone, which reads as a cap.
- **A cost to weigh is a notice.** A raised cost is a warning `Notice`, a forced
  abandonment a danger one, and the floor's reason a live warning one: a mark and
  coloured words, never a tinted strip.
- **The token pools are `TableRoster`.** One line per player in turn order, the
  count as `trailing`, and the clock on whoever the game is waiting on (the same
  set the player row marks), so there are no player-coloured pills with a count.
  Names are body size, as the boards draw them.
- **The acts are a track, not three boxes.** Esteem, Knowledge and Power sit on a
  line; the one in play is deep gold with a 2px gold line under it, a finished act is
  faint with a tick after it (so "done" doesn't rest on colour), and the ones to come
  are plain. The track names no step: the heading says it.
- **Inviting is a button by the lobby's sentence, filled while it's the host's
  next move.** A host alone gets a filled "Invite friends" with Start Prologue
  greyed beside it; once someone joins, Start is filled and Invite is the
  secondary; a guest gets the secondary. It shares the table's join link (the
  share sheet on a phone, a copy elsewhere, "Link copied." in the success
  colour). Under it, "Or tell them the code ABC234." in small secondary text,
  the code in mono, for reading aloud. It replaced the roster's dashed "invite
  chair" (2026-12-04), a control drawn like no other and quieter than the greyed
  Start above it.
- **The end is the Prologue's recap.** `EndedView` is one line of thanks and
  `shared/StandingsRecap` with the final board: every player at their real place, the
  dummies' ranks empty, nothing sorted by total and nothing renumbered. The at-risk
  badge leaves the player chips once the game has ended (the page passes no counts),
  because nothing can be broken after that.

`lobbyShakeupEnd.test.ts` checks what these emit and that none of them draws a
box; `tests/e2e/shake_up.spec.ts`, `ending_vote.spec.ts` and `lobby_invite.spec.ts`
read the painted result.

### The Prologue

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
- **The recap is shared.** `shared/StandingsRecap.svelte`: a board, a row per
  player with their assets by type and a ›, and Laws and Rumors as two › rows.

`prologueScreens.test.ts` checks what these emit, and that no screen draws a
heading; `tests/e2e/prologue_screens.spec.ts` reads the painted result.

## Motion & the deck

**Reduced motion.** Every animation and transition needs a
`@media (prefers-reduced-motion: reduce)` guard, written in the same file as
the keyframes so the two can't drift. The rule the guards follow
(`adr/PROLOGUE_UX_ROUND2_PLAN.md` §3c, owner's ruling 2026-08-04): `reduce`
removes **motion**, not **feedback**. A guarded interaction still scrolls to
its target, still changes state, still shows its confirmation — it just
arrives instead of travelling. For the part CSS can't reach, ask
`lib/reducedMotion.ts` (`scrollBehavior()` for `scrollIntoView`); never
hard-code `behavior: 'smooth'`.

**When something moves** (owner, 2026-12-11, the Motion board):

- **Only for a change made while the player is watching.** The first load, a
  reconnect and a tab coming back show the state as it is, still; so does
  anything that happened while the tab was hidden. Every change a WebSocket
  event brings while the table is on screen moves, a phase change included.
  `lib/motion/watchGate.ts` answers this for the table page (`useTableMotion()`);
  a new moving piece asks it rather than deciding for itself. A re-read of the
  table that the player is watching passes `'live'` to `loadGameState`; any
  other read arrives still. A newly mounted piece arrives still.
- **Each part at its own pace.** A mark (a clock, a badge) 150–200 ms, a line
  of words 200–250 ms, a flourish up to about half a second. Ease out for
  what arrives, ease in for what leaves.
- **Cause before effect.** The mark that says who moves first; the words follow
  300 ms after it (`wordsDelay()`).
- **A flourish only for the viewer.** Bounce or ring only when the change is
  about them; changes about others slide or fade.
- **Nothing jumps and nothing crosses.** A row makes room before something
  arrives and closes after it leaves; a moving mark stays inside its own
  container.
- **Reduced motion keeps the feedback as 120 ms linear fades.** No slide,
  bounce, turn or growth.

The pieces so far: the chips' clock (`table/ChipClock.svelte`) and words that
turn over like a ledger line (`shared/LedgerTurn.svelte`: the step heading's
who-line and label, and the table's title).

**No playing cards.** Suits and card faces were retired from the game UI on
2026-08-04 (`adr/PROLOGUE_UX_ROUND2_PLAN.md`, decision 1 + the Session 3
ruling). A suit was a strict alias for two facts the UI can state directly —
the asset type it makes (`AssetTypeIcon`) and the ranking track it feeds
(`trackCode.css`) — and the two readings collide, so a player who learned one
was misled about the other. A card's face is never drawn: the screen shows the points it
scores, never "king" or "ace" (DECISIONS, "Points replace ANY: the screens"). The API still speaks suits and values; that is the
server's storage format, not vocabulary for the screen. `SuitGlyph.svelte`
and `cardGlyph.css` are gone — don't reintroduce them.

**Three layers, three words for the wild.** The API says `heart` (and
`card_suit: 'H'`) — storage. The code says `wild`
(`SheetTrackProfile.wild`, `isWild()`) — the concept, a
card with no track yet. The screen says **`ANY`** — the label. Each layer keeps
its own word on purpose (`adr/PROLOGUE_UX_ROUND3_PLAN.md`, decision 2); don't
rename one to match another. (A code is plain text now, so the dashed `.wild`
box it once wore is gone; the dash survives on the ranking board's marks for an
ANY, which have no word to read.)

**A code in a sentence needs different words than a code in a chip.** `ANY` is
a real English word, so in running prose it parses as the quantifier before it
parses as the label: "your ANY cards" is broken grammar on first read. In a
chip (`[ANY] 3 in hand`) it needs nothing. In prose, write the code styled
(`.track-code`) and give it no noun, no "an" and no plural "s": "Each ANY counts
toward whichever track you spend it on", "ANY 3" in a label, "2 ANY" in a
sentence (owner, 2026-12-10, replacing Round 3's "a card marked ANY").

## Errors

Decision history in `adr/ERROR_HANDLING_PLAN.md`. Four rules.

**1. A load error and an action error never share a variable.** They have
different lifetimes, and conflating them forces bad behaviour in both
directions — the bug that produced this section.

| | load error | action error |
|---|---|---|
| means | the screen has no data, or stale data | one control the player used failed |
| lifetime | sticky | until the player tries again |
| cleared by | a **successful load**, and nothing else | the next attempt at that action |
| renders | where the missing content would be (top of the view) | next to the control that raised it |

The clear goes at the **end of the success path**, not on entry: clearing on
entry blanks the message mid-flight, so a *failed* retry looks like it did
nothing. Worked examples: `loadGameState` / `toneError` in
`routes/table/[id]/+page.svelte`, `loadError` / `actionError` in
`PrologueView.svelte` and `ShakeUpView.svelte`.

**2. Put the message where the player is looking.** A message rendered under
the page header while a modal is open is painted *underneath* that modal —
every dialog in this app is a fixed, scrim-backed overlay. A control inside a
sheet, modal or panel needs an error slot inside that same surface. Existing
slots to reuse before adding one: `ResolvingCard`'s `error` prop (the plan
tree's slot, used by 10 of 11 panels) and the `setError: (msg) => void` prop
the `war/` sub-components take to lift their message into the parent panel.

**3. Render through `ErrorText`, never a raw `<p class="error-text">`.**
It carries `role="alert"`, which cannot come from CSS and which these
messages need — they are almost always *inserted* after an action. It draws
a danger notice, not bare red text: the danger mark sits beside the words, in
the danger colour, so a message is read as a notice even by someone who can't
tell the colour apart. Two variants, matching the two class namespaces (kept distinct because the
`plans/` tree has its own unscoped `.muted`; see `statusText.css`):

```svelte
<ErrorText message={loadError} />                    <!-- .error-text  -->
<ErrorText message={prepError} variant="panel" />    <!-- .res-error   -->
<ErrorText message={error} extra="inline" />         <!-- extra classes -->
```

Because the element belongs to `ErrorText`, a parent's scoped CSS no longer
reaches it — style `extra` classes through a scoped ancestor with
`:global()`, e.g. `.table-page :global(.error) { … }`.

**4. A swallowed error carries a comment saying why.** Silent `catch {}` is
often right — a failed background refresh should leave a working page alone
(`refreshTables` in `routes/profile/+page.svelte`), and WS-backed refetches
are eventually consistent anyway. But the reasoning has to be on the page, or
the next reader can't tell a decision from an oversight.
`designTokens.test.ts`-style guard: `errorHandling.test.ts` fails the unit
suite on an uncommented empty catch.

The message itself comes from the server wherever there is one — `apiFetch`
throws an `ApiError` whose `message` is the handler's `{"error": …}` string,
already written for players. Branch on `err.status`, never on the message
text. The `'Could not …'` fallback in each `catch` is only for the case where
the throw wasn't ours.

### The chat feed

One chronology, no threads. What each thing in it looks like is decided by what it
*is* (the shared recipes above supply the pieces); the files are
`components/ChatPanel.svelte` and, beside it, `components/chat/`.

- **Dividers are centred, in three weights** (`chat/FeedDivider.svelte`). The day
  ("Yesterday") is faint and 12px. Where the new messages start is main parchment,
  and its words carry the count ("4 new"), because the Chat tab shows no number.
  A row boundary is deep gold at 14px, the game's own colour. Centring is only for
  boundaries; nothing a player said is ever centred.
- **A message** is a byline over a full-width body. The byline is the one place it
  spends player colour, with that player's shape (12px, the floor) beside the name.
  A character wears its owning retinue's colour and shape. In a scene the story is
  the point, so a peer's name is italic in its owner's full colour, and table-talk
  is the aside: a 12px name in a 35% tint of the speaker's colour, and words at 14px
  in secondary text. Outside a scene table-talk is the conversation again, in full
  colour and size. Neither has a ground behind it: a ground would be a box around
  something nobody touches.
- **A log line** is 14px secondary text behind a 16px family mark (`LogMark`),
  centred on the row. Important lines are deep gold, with no rule beside them (a
  rule would collide with a span's own); minor ones are faint. **War's lines wear
  the barbute in war red** in place of the flag (`markForCode` sends `plan.make_war`
  to the `war` family), and a Make War plan's header does too. **An asset line
  wears its asset's type icon** (see Log marks).
- **A row's time is a floating chip** (owner, 2026-12-12): every log line, ranking headline and
  message, on every device, shown on hover or tap. It is raised over the row's top-right edge,
  wholly above the row, so it takes no room, moves no word and covers none of its own row's (it may
  cover the end of the row above). One recipe, `.time-chip` in `ChatPanel.svelte`: the raised fill,
  a `--color-border` hairline, fully round, 24px high, faint 12px, no shadow. A message's chip also
  holds its "⋯". Hidden, it is clipped to nothing (not `display: none`), so it can't be pressed but
  Tab reaches the "⋯". On a mouse it stays 300ms after the pointer leaves, so a move to the "⋯"
  through the row above gets there. A tap on a row at the feed's top edge moves the feed just
  enough to show the chip.
- **A plan's resolution, and a scene, fold** (`chat/SpanHeader.svelte`): one header
  row, the only part drawn as a control (a `tapRow.css` disclosure row with a caret), and its
  lines indented behind a thin `--color-border` rule, never a card. Open, the
  line under the header moves to the foot of the span. The header
  carries the family mark, the name, the preparer's shape (plans only), a status
  word and the caret. The status word is "Resolving" while it runs; once it ends,
  Make (green) or Mar (red), or "Fell through" / "No effect" in plain text; Make War
  and Clandestinely Liaise show none, since the book gives them neither
  (`#lib/chatView.ts`). The plan's closing sentence stays under the rule even when
  the span is folded, so a shut span still says what comes next. A folded span with
  something unread carries the blue dot, on the name's corner. A scene in progress is locked open: its
  header is disabled, says "Live" and has no caret.
- **Header and composer.** The header is one line: the Hide edits switch
  on the left (it hides the Trace tier, which is edits to existing text and
  no-op notices) and Tones on the right, each half the width. Tones is a
  mark, the word, the bare count of set tones and a › (the same row as Laws
  and Rumors in the closing recap), because it opens a sheet. There is no heading
  on a phone (the tab names the pane) and the column's name comes first in
  columns. The composer is one line, 44px, the height of Send: a box that grows with
  its text to five lines and then scrolls, with an @ inside its right edge (a 44px tap
  area, secondary text). Beside it is Send, a 44px square with a paper-plane mark, the
  house main button (deep gold, greyed out until there is text, so it never spends
  the deep gold on nothing). Above them is the speaker's name, with no label, only
  **when there is a voice to choose**: its accessible name still says "Speaking as".
  The keyboard opens only when the box is tapped: nothing here ever calls `focus()`
  on arrival.
- **A peer's words in the box are framed in grey, and a ping is a name in the box.**
  Says draws a grey “ before your words and a grey ” right after the last one (a grey
  “…” while empty, none once you type your own); Does opens with the peer's name in
  grey. The frame is a transparent textarea over a copy of the same text in a layer
  with the same font, padding and wrapping (`.ghost`), and the textarea's `text-indent`
  is the opening mark's measured width. A picked @name is plain text in the box and
  becomes its id token only on send (`chatMentions.ts`); the feed draws a token as the
  current name (`MentionedText`), never as HTML.
- **A message has a sheet, and your latest can be edited in place** (owner, 2026-12-05).
  A long-press (about 500ms, still within 10px; touch and pen only) on a player message
  opens `chat/MessageSheet`, the house sheet (`RetinueSheet`); a mouse and a keyboard reach
  the same sheet by the "⋯" in the message's time chip (its 44px tap area reaches up from the
  chip), seen on hover or keyboard focus and never on a touch screen. Its title is "Your message · 9:40" or the speaker's
  name, then the message as drawn, then Edit (your own latest only), Copy text and Unread
  from here, each a 44px row. `-webkit-touch-callout: none` stops the browser's own menu,
  text selection is off only while a touch is held (`data-pressing`), and the tap that
  ends a long-press is swallowed so it can't also toggle the time (`lib/longPress.ts`).
  **Editing happens on the message**: it becomes the box's own field (`chat/ComposerField`,
  shared with the message box, so the @ list and a peer's grey Says / Does frame work in
  it) under a small "EDITING" label, with Cancel (the secondary look) and Save (the main
  one); ↑ in an empty box starts it, Enter saves, Escape cancels. The persona is never
  shown as a choice. "(edited)" follows the words, faint and 12px, for everyone.
  **Unread from here** assigns the marker the rewind route returns and holds the feed's
  own read reports. Only the reader ends the hold: a scroll of more than 120px from where
  they were, a jump from the Public Record, or leaving the pane (the Chat tab's `visible`
  going false). The app's own scrolls (following a new post, a send, loading older posts)
  move the reference point by what they scroll, so a new message never ends it.
- **The blue dot on Chat clears once the new messages have been on screen.** Opening
  the chat with unread lands on the "N new" divider (a quarter of the way down), not
  at the bottom, so the reader starts where the new messages start. The
  read marker moves two seconds after the pane is on screen, the window is visible
  and the reader is within 150px of the newest line, and it moves only as far as the
  newest post that was on screen when that was decided. Leaving the pane (a tab
  switch, navigating away) sends a report already pending and nothing else: it never
  marks an unread run as read. The tab and the column name both read the marker, so
  they clear together.
- **The Tones sheet has two shapes.** Before the Main Event it is the grid of tiles
  you set tones on. Once tones lock it lists only the topics someone set, grouped
  Include, Avoid detail, Never (a swatch and a word each), with one line counting
  the rest (`#lib/toneGroups.ts`).
- **Each player keeps their own setting, and the tile shows the strictest.** A tile
  someone else holds above your own setting (the floor, everyone else's strictest,
  isn't No opinion and is stricter than yours) wears the floor arrow in its top
  corner; your own tiles, ties and ones you've raised above someone's lower
  setting carry none. The key gains a
  line under the swatches (the arrow on a grey chip, "Someone raised it · you can
  only raise further"), and the swatches are joined by `›`. A tap that finds
  nothing higher (someone else's Never over yours) wiggles the tile and lights
  that line for a moment, with no sentence; reduced motion keeps the light and
  drops the wiggle. Two Nevers are a tie: a tap clears yours and the arrow
  appears, so the next tap wiggles.
  The wording and the mark are the owner's (DECISIONS, "Shared tones").

### Log marks

`LogMark.svelte` (`frontend/src/lib/components/`) holds 17 house SVG marks —
13 for the chat log, one per system-post family, plus four requested by name
and never reached through `markForCode`: `chat` (rule 5), `clock` (the waiting
glyph), `war` (the barbute) and `written` (the pencil for words a player wrote) —
retiring the old Unicode
`FAMILY_GLYPHS`, of which only `§` actually existed in Spectral (the rest each
resolved to a different fallback font per platform, the real cause of the
metric fudges the old CSS fought). House icon idiom, same as
`AssetTypeIcon`/`CrownGlyph`: 24×24 viewBox, `stroke=currentColor`,
stroke-width 2, round caps/joins; die pips are the one filled/unstroked
exception. An unknown family renders nothing — every family is meant to have a
mark, so a blank is the louder bug than a fallback bullet.

`markForCode(code)` in `#lib/chatFeed.ts` routes a `system_code` to a family
(covered by `chatFeed.test.ts`). `handler/system_posts_marks_test.go` guards
the other direction: no mark character may be baked back into a Go body string.

**Sizing.** The mark box is owned by the caller's `.log-mark` span, not the
component: `width/height: 16px`, `align-self: center`, `flex-shrink: 0`,
`color: var(--color-text-faint)` — overridden to `--color-accent` on
`.log.important`; war's barbute brings its own red (`BarbuteMark`). Centre, **not
baseline**: a geometric mark centres, a letterform sits on the baseline.
`line-height` is never set anywhere in the chain, so it resolves to `normal` and
Spectral's own `hhea` metrics (ascender 1059 + descender 463 over 1000 upm) decide
the row. A 16px centred mark grows it by 0px; a 16px baseline-aligned one would
add 1.50px.
Don't add a `line-height` to "fix" this, and don't switch centring to
baseline or start (owner ruling: centring is right, including on rows that
wrap to two lines).

**The rules the set follows** — owner-approved 2026-07-22, don't re-litigate:

1. One mark per family, every family. No bullet fallback. (The `asset` family
   draws no `LogMark`: its routine lines wear the asset's own type icon, rule 5's
   one exception. A claim's "gained a rank on ANY track" line is the same kind of exception: it
   wears `NoAssetGlyph`, the dash for a slot with no asset, drawn by the
   panel; `markForCode` says `no_asset`. Owner ruling 2026-12-09.)
2. The mark never encodes outcome, severity or magnitude. Severity is the
   gold rule, identity is the player's colour, objects are italic; the mark is
   only the *noun* — which part of the game the line belongs to.
3. Never bake a mark into a body string. Bodies are prose owned by the
   log-markup renderer; the mark slot is the mark slot. (The Go guard test
   enforces this — it caught the scales headline and the crown emoji.)
4. The mark must render from something the app ships, or its shape, weight and
   colour are the reader's OS's choice.
5. The set is where house marks are *drawn*, not only where log families are
   listed. `chat` (a single rounded bubble — the mobile chat bar and the
   profile card's unread chip) has no `system_code`, is never reached via
   `markForCode`, and is requested by name — it lives here so "where do the
   marks live" has one answer. A new mark still needs owner sign-off; this
   one got it 2026-07-25. **The one borrowed mark that is not drawn here** is
   the asset line's: it wears `AssetTypeIcon`, the app's own mark for an asset
   wherever one is drawn (owner ruling 2026-12-08, which retired the crest that
   nothing else drew). The set keeps no `asset` drawing. Check the set before
   drawing: `scene` is a pair of quotation marks and `rumor` is two offset
   bubbles, so the speech-shaped corner of the set is crowded.
6. **Detail goes where there's room for it.** `chat` and `rumor` swapped
   shapes on 2026-07-25 for this reason. `rumor` renders in one place, the
   log slot, always at 16px, so it can afford the two-bubble shape — which
   also suits it, a rumor being a thing passed between voices. `chat` renders
   at 14px on the profile chip and 18px on the bar, i.e. it is the only mark
   that goes below 16px *and* it sits on the app's highest-traffic surface,
   so it holds the simplest shape in the set. Before assigning a shape, check
   the smallest size its slot will ever render at.

**Asset lines.** An asset line's noun is the asset itself, so its mark is the
asset's type icon, the one the asset pickers and the help already draw:
`created` and `renamed` wear the asset's type (looked up from the asset the line
names; a line whose asset the client does not hold keeps an empty slot, never a
crest); `main_character` wears the peer icon, since a main character is always a
peer; `refreshed` wears the die (`roll`), faint like every log mark, never orange.
The icon inherits the slot's ink, not its own `--color-text`, so on an important
line it takes the accent gold, like every mark in the slot.
Propose Duel's finished "Stakes set" line wears the peer icon in the same slot,
since both duellers are peers. The plan page's Refresh heading takes the die
before its word, in the heading's own gold, so the action, the leveraged card's
die and the log's line share one mark.

**Hostile-verb amendment.** Verb class has no channel of its own, and tearing
isn't a *severity* of writing — it's a different act on the same noun. So a
family carries a *second* mark when it contains a categorically hostile verb.
Exactly two qualify: `marginalia` (`torn` → torn sheet) and `asset`
(`taken`/`destroyed`/`leveraged` → crossed swords; a forced leverage is
`leveraged` too, so it never takes the die). The hostile mark is a
different object, not a damaged one — at 16px a crack or a nick is invisible.

**Borrowing a mark outside the log** is rule 5 working as intended, not an
exception to it: the prologue closing stage's "Shore up at-risk assets" row
renders `<LogMark family="tear">` at 16px, because those assets are one tear
from destruction and the torn sheet is already the house's word for that.
Borrow by name, size the box yourself (the component fills whatever box it is
given), and only when the mark's *noun* is the thing the slot is about — a
mark picked for its silhouette is a new mark, and that needs owner sign-off.

**One ranking mark, everywhere.** The `ranking` podium is *not* chat-only.
`PublicRecord.svelte` reuses the same `<LogMark family="ranking">` on its engrailed
dividers (`.engrailed-rank`, 16px), so the Public Record and the chat card share one
component and can't drift. Consequently `★` now means **only Main Character**
(the `AssetCardSelectable` badge) and `✶` **only the Shake-Up**, app-wide —
neither doubles as the ranking marker any longer. Help's Public Record
figure draws the same podium on the same engrailed line (owner, 2026-12-04; it once
left the podium out as unreadable at that scale).
