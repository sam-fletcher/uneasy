# Colour

Two tiers, both defined in [frontend/src/app.css](../../frontend/src/app.css):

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

## Surfaces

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

## Text

Three parchment shades. **Faint is the dimmest any text gets**, and no text
uses a cool grey.

| job | token | on page | on raised | on raised twice |
|---|---|---|---|---|
| main | `--color-text` | 13.7:1 | 12.2:1 | 10.7:1 |
| secondary: secondary lines, log lines, tab labels | `--color-text-secondary` | 9.1:1 | 8.1:1 | 7.1:1 |
| faint: timestamps, captions | `--color-text-faint` | 5.9:1 | 5.2:1 | 4.6:1 |
| deep gold as text: a step's heading, a sub-heading (the plan list's 16px track names among them), a field label | `--color-text-gold` | 7.8:1 | 6.9:1 | 6.1:1 |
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

### A watcher's copy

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

**Faint text in a copy falls under the 4.5 floor** (the figures are under [Text](#text) above).
The owner accepted that, so leave faint text as it is: [Several players
acting](../decisions/screen-anatomy/several-players-acting.md), "Watching and handing off".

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
  ◆ lyn", and "When ◆ lyn is satisfied" over a copied scene's ending), which sits inside
  `StepHeading`, beside the step label that does fade. A new own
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
- **Who it is for.** `heading.watching` (`lib/table/stepHeading.ts`), derived from the same waitees as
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
  is theirs, in their words ("you" included, except in a fact, which names them: design principle 10), and
  the copy matches their screen by construction. The
  test is literal: set it beside their screen; only the fade, greyed-out buttons that do nothing,
  and what the viewer may not see may differ. A panel therefore has **no branch of its own for a
  watcher**: write the actor's screen once. Two things need the real viewer, in `ctx.viewerID` /
  `viewerOf(ctx)`: what the viewer may not read (decide it from the viewer's own payload, never from
  the drawn-as id: a copy lists secrets by existence, not by what the actor has read) and the viewer's
  own optional move, which sits below the copy under its own sub-heading in `data-watching='off'`.
- **Its controls do nothing.** `copyGuard` (`lib/plans/copyGuard.ts`) on the switch's container swallows
  every press, keystroke and change on a control inside a copy, except anything that only reads (a
  disclosure, `aria-expanded`, or `data-reads`) and anything inside a `data-watching='off'` wrapper.
  The guard also marks each blocked control `aria-disabled` and `data-copy-inert`, for assistive tech;
  no stylesheet draws a look for that marker (see "A copy's buttons" below).
- **The row above a copy: "Ping me when it's my move ›"** (`WatcherPingRow`, `lib/notifications/pingMe.ts`; the 2026-12-08
  ruling). A tap row led by the notifications bell and ending in the arrow, the first line of the play column, for a viewer looking at a copy on a
  device that won't get a push (push off, blocked, iPhone Safari not yet on the Home Screen, or a browser with
  no push at all; hidden when it is on). It is **the viewer's own and is never faded**: it sits in the page's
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
- **A copy's buttons are drawn as the actor sees them, and only the fade dims them.** A main button is
  deep gold, and a chip, option card or checkbox keeps its own look; none is dropped, and none does
  anything (`copyGuard`). So nothing re-styles a control for being in a copy: no rule is keyed on
  `[data-watching='true']`, and the disabled looks leave out `[data-copy-inert]` (the guard's mark, set so
  assistive tech hears "disabled"). A control the actor's own screen also draws locked (a Pay button with
  nothing picked yet) is locked for real, and keeps the locked look in the copy. Two tests hold this:
  `watchingCopy.test.ts` (no stylesheet keys a rule on a copy or on the guard's mark, and a guarded chip, card,
  button and checkbox look as an unguarded one) and the e2e audit. Anything that only reads (a disclosure,
  an asset card's sheet) still opens. The ruling: [Several players
  acting](../decisions/screen-anatomy/several-players-acting.md), "A copy's buttons are drawn as the actor
  sees them".
- **The container adds no box** (`display: contents`), so wrapping a step in it moves nothing. For
  that reason put the attribute on a wrapper, never on an element that has its own layout.
- **`--color-text-gold` and `--color-theirs`** were made tokens of their own so the old grey switch
  could push them down without touching what shares their colour. They are still aliases of
  `--color-accent` and the secondary shade and now do no separate job.

## Borders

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

## Gold: two tiers, two meanings

| job | token | for |
|---|---|---|
| **deep gold**: the game | `--color-accent` (as text: `--color-text-gold`) | the brand, the main button, crowns, the viewer's own score on the Prologue board, important log lines, in a Prologue claim what came from the tile, headings' *words* and, in the steps a player follows in their browser or phone, each name to look for and its icon (`--color-text-gold`, `shared/StepList`) |
| **bright gold**: you | `--color-you` | the border of what you've picked, your focus ring, the waiting glyph on your chip (never on Play: that is the red badge) |

A Prologue claim in the chat is deep gold where it came from the tile (its name and glyph, its
asset, the law's or rumor's icon, a title's note sheet). The claim's row and the rule down its side
set it apart from an important log line, whose own words are gold.

Keep bright gold off headings and off fills. **A selected thing gets a 2px
`--color-you` border and no fill**, plus bright text on a chip or a tick on a
card. The main button stays deep gold, which leaves bright gold for exactly
three things: your picks, your focus and the waiting mark.

Focus ring: `outline: 2px solid var(--color-you)`. The shared recipes (buttons,
chips, rows, sheets) all use it.

## Meaning colours

Never rely on colour alone. Pair each meaning colour with a word, and each
player colour with a shape, so the screen still works for colour-blind
players.

- **red** (`--color-danger`, `--color-danger-muted`): things lost or at risk
  (errors, at-risk assets, Mar, torn marks, the "never" tone, and the Events log's mark for a
  destroyed asset or a torn note, whether or not the line is important), war, and a demand: its hand
  (`DemandHandMark`, drawn like war's barbute) and the who-line's "demanded from …", wherever
  they appear, including on an important line in the Events log, where most marks
  turn gold and the hand stays red.
- **orange** (`--color-warning*`, `--color-leveraged`): caution. Two jobs, two
  names: `--color-warning-border` for a border, and `--color-warning` for text
  and for the brighter step a warning border takes when its element is
  interactive. A leveraged asset (`--color-leveraged`), its mark on the log's line included.
- **green** (`--color-success`): it worked (Make, success), or someone's online.
- **blue** (`--color-highlight`, `--color-info`): something to gain (a difficulty that others roll
  against included, `DifficultyPiece`'s `forGuests`), or
  information. In the Prologue, a take, always beside its word: "Takes" in the tile picker,
  "Took" in a claim in the chat. In the Events log, the mark of an asset that changed hands (the words say
  who took or gave what; the reader may be the one who lost it). The log's colours: [Log marks](components/log-marks.md).

Options a player is choosing between stay uncoloured (Aid and Interfere are
told apart by their words and position), because colouring one would steer
the choice. Results and states may take a meaning colour. Status words such
as "Resolving" or "Set aside" are plain secondary text, not chips.

## Player colours

Categorical, owned by `lib/players/playerColor.ts` (`DEFAULT_PALETTE`, with the names in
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
  gem.** `shared/PlayerShape.svelte` draws them from `lib/players/playerShape.ts`; a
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
`player-name` convention under [Typography](../STYLE_GUIDE.md#typography)), and **a peer's name in a scene is
italic in its owner's full colour**, the way a peer's name reads everywhere else.
Inside a scene the story is the point, so peers are loud; table-talk is the aside and
is quieter (see [Typography](../STYLE_GUIDE.md#typography) and [The chat feed](components/chat-feed.md)). **A peer's colour is always its owning
retinue's**, never the player currently roleplaying it; the byline's faint `(name)`
tag identifies a borrower. Grey (`--player-unknown`)
means "a player you can't see or can't find": a hidden source, or an id that
matches nobody. It is upright, with no shape, and is never used for table-talk
or to mean "a quieter player".

## Rules of thumb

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
  effects (shadows, scrims), not palette. Only sheets and the peeks cast shadows. (The homepage's
  drawing of paper cards is a picture, not UI, and keeps its own: DECISIONS, Sharing.)
