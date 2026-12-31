# Style guide

The living reference for Uneasy's visual language. Decision history lives
in `docs/decisions/adr-009-design-tokens.md` (colour architecture) and the git log; this
file is what you consult while building.

Every screen is on the tokens below, and guard tests hold it there: a colour
literal outside `app.css`, or a font size, gap or radius that is not a token,
fails the unit suite.

**To see what exists, open `/dev/styleguide`.** It renders every token and every
shared piece in each state, from the real components, with each value read
from the browser, so it can't drift from the app. See [The styleguide](style/components/styleguide-page.md).

**One home per meaning.** This file and `docs/style/` hold how things are
built: tokens, components, recipes, and the details no ruling chose. The
owner's ruling behind one, with any pace, size or colour the owner chose, its
reason and the alternatives that lost, lives in
[docs/decisions/screen-anatomy/](decisions/screen-anatomy/README.md): cite it
rather than restating it. The token tables below are the exception, because
they mirror `app.css` and unit tests hold them there. Two copies drift apart,
and once they disagree nobody knows which is current. Where this guide and the
code disagree, the code says what's built.

This file holds the rules every frontend change needs: tokens, the type scale,
gaps and corners, typography, and layout and interaction. Everything about one
part of the app is in its own file under `docs/style/`, one file per subject so
that parallel changes don't edit the same file. [The rest of the
guide](#the-rest-of-the-guide), at the end, says which to read when.

## Tokens at a glance

| what | tokens | where it's guarded |
|---|---|---|
| colour | `--color-*` aliases of `--<family>-<step>` primitives | `designTokens.test.ts`: a colour literal anywhere but `app.css` fails |
| font size | `--text-label`, `-small`, `-body`, `-heading`, `-title` | `scaleTokens.test.ts` |
| padding, margin, gap | `--space-1` … `--space-6` | `scaleTokens.test.ts` |
| corner radius | `--radius-piece`, `-control`, `-chip`, `-sheet`, `-dot` | `scaleTokens.test.ts` |
| widths, heights, breakpoints | `--layout-*` and see [**Layout widths**](style/layout-widths.md) | `layoutTokens.test.ts` |
| touch target | `--size-tap` (44px): the smallest a pressable thing may be. The exceptions are an asset's name in text and the "Laws, rumors and tones" link (see [**Inline text**](style/inline-text.md)), and the "?" marks (see [**Help marks**](style/components/recipes.md)) | `tapTarget.test.ts`, for the shared recipes |

A token's name describes its job rather than its pixels, so tuning a value
means editing `app.css` and nothing else.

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
| `--text-label` | 12 | timestamps, uppercase labels, **a sub-heading inside a step** (deep gold, uppercase, letter-spaced; the plan list's track names are the exception, at 16px) |
| `--text-small` | 14 | secondary lines, log lines, chip names, tab labels, finished steps, **a field's prompt**, the who-line above a step heading |
| `--text-body` | 16 | chat, step text, **every input** |
| `--text-heading` | 18 | the open step's heading, sheet titles, the title bar, the peers of a set piece, and the Public Record's three tab headings |
| `--text-title` | 22 | page titles, and the name on an asset's peek |
| `--text-display` | fluid | the landing page's cover title only, in `--font-display`: the one documented exception |

Inputs use `--text-body` without exception: iOS Safari zooms the whole page
when a focused input is set below 16px. "Inputs" means the text-like types: the
global input look in `routes/+layout.svelte` leaves checkboxes and radios out. The
app has no plain ones (see **Checkboxes** under [Recipes](style/components/recipes.md)).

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
  the table under ["Inline text"](style/inline-text.md).
- **Typography identifies what a word is, not how loud it is.** Log bodies
  carry two server-written marks and no more: `**name**` for an asset
  (`.asset-name`, italic) and `@@id|name@@` for a player (`.player-name`, that
  player's colour): the same classes the components use, from one sheet,
  `shared/inlineText.css`. Verbs and
  everything else stay plain — importance is already carried by the row's
  tier. Both marks are emitted in `handler/system_posts.go` and parsed in
  `lib/chat/logMarkup.ts`; posts written before a mark existed simply render
  plain.
- **Inline text** has three kinds, each with its own component: see ["Inline
  text"](style/inline-text.md).
- **Bold** is reserved for standalone numeric counters (rank/status
  numbers, badge counts), the label of the main button, where dark ink on
  a gold fill needs the weight to stay legible, and the names to look for in a
  step's list (`shared/StepList`), which players skim for, as the
  [Notification help](decisions/notification-help.md) board draws them. Names, labels, and values stay
  regular weight.
- **Headings are not an exception.** `+layout.svelte` resets `h1`–`h6` to
  weight 400, because the UA default would otherwise put every heading in
  the app on Spectral's 600 cut. Headings carry hierarchy through size,
  gold, uppercase and letter-spacing; weight is not a fourth channel. A
  heading that needs weight overrides locally, with a reason.
- Uppercase labels (badges, section headings) carry letter-spacing
  (`0.05–0.14em`) and small sizes; they are labels, not emphasis.

## Layout & interaction

- **Mobile-first.** Design and verify at a narrow viewport (360px) before
  desktop. Tap targets ≥ 44px (`min-height: var(--size-tap)` on buttons and rows); the
  exceptions are a pressable asset name and the "Laws, rumors and tones" link (see [**Inline
  text**](style/inline-text.md)), and the "?" marks (see [**Help marks**](style/components/recipes.md)).
- The panes are tabs below 744px and columns above it (see [**Layout widths**](style/layout-widths.md)).
  Which pane you picked is kept only for the visit and is never a history entry,
  so Back leaves the table; only sheets are dismissed by Back.
- Wide content scrolls inside its own container — the page never scrolls
  horizontally.
- Disabled-but-tappable: prefer `aria-disabled` + an explanation on tap
  over `disabled`, so mobile users can discover *why* (see Make Demands
  eligibility).
- **A chevron down expands here; a chevron right takes you somewhere.** The mark
  on the right of a row states what tapping it does ([Inside a
  step](decisions/screen-anatomy/inside-a-step.md), "Disclosures and rows that open
  elsewhere"):

  | mark | meaning | examples |
  |---|---|---|
  | `⌄` caret: a chevron pointing down, flipping up (a 180° turn) when open | expands in place | notifications, a finished line's detail, a folded plan in the chat |
  | `›` arrow: a chevron pointing right | opens a panel elsewhere | the Help panel (the lobby's rules row, which keeps the "?"), tones, a Public Record line, a war |
  | none | nothing to do | a completed item |

  Tones open a sheet, so their row takes `›`. Both marks are a stroked chevron,
  and direction is what tells them apart: down and up mean *here*, right means
  *elsewhere*. Both are **20px in secondary text**, drawn by
  `shared/RowMark.svelte`. `shared/ChecklistRow.svelte` picks the mark from its
  `action` prop, so use it rather than hand-rolling a row. A tappable row has
  **no box**: it is a 44px line marked by its caret or arrow, with a thin rule
  beneath (see [Recipes](style/components/recipes.md)).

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

## The rest of the guide

Read the file for what you are touching before you build it. A new subject gets
a file of its own here and a line below, rather than a section in this file.

**Across the app**

- **Colour** — choosing or changing any colour: a surface, text, a border, a
  watcher's copy's grey, gold, a meaning colour or a player's colour:
  [style/colour.md](style/colour.md).
- **Inline text** — a player's name, an asset or peer's name, or a player's own
  words inside a sentence, a heading or a control:
  [style/inline-text.md](style/inline-text.md).
- **Layout widths** — a column, a sheet's width, a breakpoint, the screen gutter,
  or anything that changes between phone and desktop:
  [style/layout-widths.md](style/layout-widths.md).
- **Motion & the deck** — any animation or transition, reduced motion, or the
  deck: [style/motion.md](style/motion.md).
- **Errors** — a load or action error, where its message goes, `ErrorText`, or a
  `catch`: [style/errors.md](style/errors.md).
- **The loading title** — a page's first "Loading…", what a redirect leaves on
  screen, or anything added to `app.html`:
  [style/loading-title.md](style/loading-title.md).

**Components and screens** (`docs/style/components/`)

- **Shared components** — before writing new CSS or a new component: what is in
  `shared/`, `plans/shared/` and `table/`, one line each:
  [README.md](style/components/README.md).
- **Recipes** — a button, chip, option card, checkbox, tappable row, status
  word, game piece, notice, sheet, help mark, mark or focus ring, and the
  selected, locked and theirs looks they share:
  [recipes.md](style/components/recipes.md).
- **Play steps** — the Play pane's steps, a step heading and its who-line, a set
  piece, a finished step, or a watcher's copy of a step:
  [play-steps.md](style/components/play-steps.md).
- **State channels on a player row** — what a player's chip or seat shows: the
  clock, the red badge, the blue dot, presence:
  [player-row.md](style/components/player-row.md).
- **The Public Record's lists** — the Events, Laws and Rumors lists:
  [public-record-lists.md](style/components/public-record-lists.md).
- **The chat feed** — the feed, its dividers, bylines, folded plans and the box
  you write in: [chat-feed.md](style/components/chat-feed.md).
- **Log marks** — a chat-log mark, `LogMark`, or a new system-post family:
  [log-marks.md](style/components/log-marks.md).
- **The war band** — the band a live war shows at the top of Play, and the sheet
  it opens: [war-band.md](style/components/war-band.md).
- **Scenes** — scene setup or the scene's panel:
  [scenes.md](style/components/scenes.md).
- **Local help** — `HelpDisclosure`, or whether something belongs in local help
  or the global Help panel: [local-help.md](style/components/local-help.md).
- **The Prologue** — any Prologue screen, the rankings board or the closing
  stage: [prologue.md](style/components/prologue.md).
- **The lobby, the Shake-Up, the ending vote and the end** — any of those
  screens: [lobby-shake-up-end.md](style/components/lobby-shake-up-end.md).
- **Pages outside a game** — the landing and sign-in pages, the app frame, Help
  or the feedback form:
  [pages-outside-a-game.md](style/components/pages-outside-a-game.md).
- **The styleguide** — adding to or changing `/dev/styleguide`:
  [styleguide-page.md](style/components/styleguide-page.md).
