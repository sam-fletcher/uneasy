# Layout widths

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
`lib/sheets/sheetHost.ts`); on a phone it covers the screen.

Rules:

- Viewport `@media` / `matchMedia` may appear **only** where the layout itself
  changes, and only with the two breakpoint literals (or their `max-width`
  complements, 743 and 1111). JS reads them from `lib/breakpoints.ts`; the table
  page reads the layout once, through `lib/table/tableLayout.svelte.ts`.
  `layoutTokens.test.ts` fails anything else.
- Components adapt with `@container` against their column, or with fluid
  CSS — never against the viewport. The play column is the named container
  (`column`). Container-width allowlist: 300 (a squeezed column) and 400 (the
  asset card's compact meta line). The prologue tile grid needs none: it is
  two columns at every width.
- **One screen gutter: 8px from each side, on every screen of the play column.**
  The Main Event, the lobby, the Prologue, the Shake-Up and the end all give their
  content the 344–424 box above, and a heading shares its edge. So do the title
  bar, the player chips and a watcher's ping row above them, and the Public
  Record's lists. Each pads its sides by `--layout-gutter`, so a different gutter
  is one line in `app.css`; a new screen reaches for the same token, and adds its
  file to the gutter guard in `lobbyShakeupEnd.test.ts`. It is not the gap between
  columns in the table above, which stays 8px whatever this becomes. The title bar
  is the exception in how it gets there: it has no side padding. Home and Help are
  44px tap boxes that run to the screen's edge, and each pins its 20px icon
  `--layout-gutter` in, so the icons line up with the chips below; the focus ring
  is drawn inside the box so the screen's edge doesn't clip it. Help's pin is the
  `atEdge` prop of `HelpButton`; the site header's and the home page's Help keep
  the icon centred. The title's side margins are 4px (`--space-1`). The gutter is
  on trial in production, and the owner decides it from that trial: if something
  feels too close to the edge, tell the owner.
  The rulings, with their reasons and what lost:
  [Foundations](../decisions/screen-anatomy/foundations.md) ("One screen gutter")
  and [Tighter names and the title bar's edge](../decisions/screen-anatomy/tighter-names-and-the-title-bars-edge.md).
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
- A pane's scrolling box is positioned (`position: relative`), so that nothing
  in it, hidden text for screen readers included, makes the page taller than the
  screen. The panes scroll and the page never does
  (`tests/e2e/table_page_height.spec.ts`).
