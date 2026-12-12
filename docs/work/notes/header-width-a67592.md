# Header width and chip centring (branch claude/header-width-a67592)

## What changed and why

The owner's 2026-12-11 ruling on the table's header and player row, in three parts. All three are built.

- **The title bar and the player row are as wide as the column group, and centred with it** (built).
  The group's box is the columns and the gaps between them, with no padding outside the outer two columns
  (owner's answer to the header-width question, 2026-12-11: "drop the columns' 8px outer padding"). It is
  one value, `--table-group`, which the table page sets per layout: the column cap at a phone, `--layout-group-two`
  (888) for two columns, `--layout-group-three` (1336) for three. The two group tokens are built once in
  `app.css` from `--layout-column-max` and `--space-2`. The panes, the title bar and the player row each use
  `width: min(100%, var(--table-group))` with `margin-inline: auto`. Home, Help and the chips keep the 8px
  gutter inside that box, so their icons sit where the columns' content starts.
  - `.panes` loses its outer `padding-inline` in the two- and three-column layouts. Its gaps stay.
  - The player row's bottom border still runs the whole window. Its contents and its two fades stop at the
    group's edges (`max(0px, calc(50% - var(--table-group) / 2))`).
- **Chips centred at every width** (built). Below 744px they were left-aligned. `justify-content: safe center`
  now applies at every width; `safe` keeps the start reachable when the row overflows.
- **An overflowing row opens with your own chip in the middle** (built). The old code called
  `scrollIntoView({ inline: 'nearest' })`, which nudged your chip into view at the left. The row now scrolls its
  own `scrollLeft` by the gap between your chip's middle and the row's middle, which the browser clamps to the
  row's ends: "as far as scrolling allows". `scrollIntoView` was dropped because it would also scroll the page's
  ancestors. It is still once on load, the order stays seat order, and the row never follows whoever's move it is.
  - It waits for the table's first full load (`tableSettled` in the table page, passed to the row as `settled`),
    and for `document.fonts.ready`. The players arrive before the row state, so the clock is added to alice's chip
    after a centring done at first paint, and the scroll stops short. The first full load is the point the
    chips' marks are the server's.
- **The breakpoints** (744 and 1112) keep their values. They are now described as device widths (an iPad mini,
  an iPad on its side), not sums of the columns and their padding. `lib/breakpoints.ts`, the STYLE_GUIDE "Layout
  widths" section, and the panes comment say so.

### What moves, at the widths the owner asked about

| window | columns (outer edges) | title bar and icons | why |
|---|---|---|---|
| 375, phone | window | Home at 8, Help at window − 8 | group = window: nothing moves |
| 600, one column | 440, centred | box 80–520, Home at 88 | group capped at 440 |
| 820, two columns (fills the window) | 0 and window edge: the outer columns' content moves 8px outward | box = window; Home at 8, unchanged | the header stays put, as ruled |
| 904, two columns | unchanged (columns 8–448, 456–896) | box 8–896, Home 8 → 16 | the group caps at 888 and centres |
| 1024, two columns | unchanged (68–508, 516–956) | box 68–956, Home 76 | the group caps at 888 and centres |
| 1180, three columns | the outer columns' content moves 8px outward; columns about 6px wider each | box = window; Home at 8, unchanged | group = window |
| 1440, three columns | unchanged (52–492, 500–940, 948–1388) | box 52–1388, Home 60, Help 1380 | group caps at 1336 and centres |

The ruling said "nothing moves where the columns fill the window". At 904 the columns no longer fill it (the
group caps at 888), so the header's icons move 8px in; the columns themselves stay put. At 820 and 1180 the
header stays put, and the outer columns' content moves 8px outward, as the owner accepted.

## How it was verified

Run against this worktree's own code: a server built from this branch on port 8192, with the private database
`uneasy_claude_header_width_a67592` (seeded games 1 and 2). A pre-change build (`origin/main` at b044a57f,
built in a scratch folder) ran on port 8193 against the same database, for the "before" screens. Nothing ran
against `main`'s containers.

- `make check-fast`: passed on the chip-only build; rerun on the final build (see the PR's Evidence).
- **Unit tests:**
  - `PlayerRow.test.ts`, "centres the chips at every width": the `.players` rule outside every `@media`.
  - `tableGroup.test.ts`: the table page sets `--table-group` per layout; the panes are that wide and have no
    outer padding; the title bar is that wide and centred; the player row's contents are that wide and its fades
    sit at the group's edges.
  - `layoutTokens.test.ts`: the breakpoints are pinned to 744 and 1112 (device widths), the narrowest columns
    fit inside them, and `app.css` builds the group widths from the column cap and the gap. The old test
    ("the breakpoints are where two and three minimum columns fit") was re-pinned, with the reason in its comment:
    the sum no longer holds, since the outer padding is gone.
  - **Bites** (`make bite`): removing `justify-content: safe center;` fails the chips test on the broken file and
    passes on the unbroken one. Removing the title bar's `width: min(100%, var(--table-group));` fails the
    group unit test.
- **e2e, new specs:**
  - `tests/e2e/player_row.spec.ts` (three tests): the chips are centred on a phone; an overflowing row opens with
    your chip in the middle, in seat order, with the left fade on; the row stays at the start when you are first.
  - `tests/e2e/table_group.spec.ts` (five widths: 375, 600, 820, 1024, 1440): the panes are the window or the cap,
    centred; the title bar and the player row are the panes' box; Home's icon sits at the group's edge plus 8,
    Help's at its right edge minus 8.
  - **Bites:** (1) the old `scrollIntoView` call in place of the centring: the middle row test fails, the other
    two pass. (2) the centring rule back inside the 744px media query: the chips test fails, the other two pass.
    (3) the title bar's width removed: all five group cases fail. Each was restored, and the fixed build was
    rebuilt and rerun.
  - A first version of the centring without the `settled` gate failed the middle row test (the clock undid the
    scroll). That is why the gate exists, and the middle test is what covers it.
- **e2e, the rest of the table page:** every spec `make pr-precheck` would list for `routes/table/[id]/+page.svelte`
  (route `/table/`): 58 specs, including the two new ones. They ran against the chip-only build and passed
  (333 tests). They are rerun on the final build (see the PR's Evidence). `PlayerRow`, `TableTitleBar` and
  `HelpButton` are named by no spec on their own.
- **Integration** (`make test-integration`) on a separate private database, `uneasy_claude_header_width_it`:
  passed on the chip-only build. No Go file has changed since, so it stands for this branch.
- **Sheets:** Help at 904 covers the Play column exactly (8–448); Help at 1440 covers Play (500–940); a
  retinue sheet at 1440 covers Play (500–940). Measured in the browser. The sheet is a column's width, so it
  moves with the column, as it should.
- **Screens** (`frontend/tests/shot.mjs`, as carol, viewport-only; before = `origin/main`, after = this branch):
  - 375px, five players (carol the third seat): before, the row starts at alice and "You" sits to the right;
    after, the row opens with "You" in the middle.
  - 375px, three players: before, left-aligned; after, centred.
  - 600px, one column: before, chips left-aligned and the header at the screen edges; after, the chips and the
    header sit under the 440 column.
  - 820px, two columns: before, the header at the screen edges and the columns 8px in; after, the header is the
    same and the columns' content is 8px further out. (`820-2col` pair.)
  - 904px, two columns: before and after, the same columns; the header icons 8px further in. (`904-2col` pair.)
  - 1024px, two columns: the columns are unchanged; the header is capped at 888 and centred.
  - 1440px, three columns: the columns are unchanged; the header is capped at 1336 and centred.
  - 1180px, three columns: the columns are about 6px wider each, and the outer columns' content is 8px further out.
    This is the change the owner accepted, not a regression.

Not run against this code: `make test-e2e` on the full suite (only the 58 table-page specs and the two new
specs). No screenshot was taken on a real phone.

## Behaviour changes to look at before merging

- The header, the chips and the row are capped at the column group and centred, from 456px to 743px (one column
  at 440) and above 888px (two columns) and 1336px (three). Above those widths the header no longer runs to the
  window's edge.
- The outer columns no longer have 8px of padding outside them, so at 820px and 1180px their content sits 8px
  closer to the window's edge, as on a phone.
- Chips centre at every width. Below 744px a row that fits is now centred, not left-aligned.
- An overflowing row opens with the viewer's own chip near the middle, not at the left (the first seat still opens
  at the start).
- The own-chip centring waits for the table's first full load and the fonts. On a cached visit (the page cache paints
  first) the row moves once, shortly after the page appears, rather than at the first paint.
- The row's own-chip scroll is still once per page load. A later move by another player does not scroll.

## Open questions for the owner

None. The header question was answered with the third option (drop the outer padding), and it is built.

Two things for the owner, not for a question file:
- The DECISIONS entry "The header as wide as the columns, and the chips centred" says the columns fill the window
  "up to 1344px with three". With the padding gone, the three-column group is 1336 (3 × 440 + 2 × 8), and the
  two-column group is 888. The entry is in the private folder, so the owner should correct it there.
- At 904px the header's icons move 8px in, where the ruling says nothing moves where the columns fill the window.
  The columns do not fill the window at 904 any more (the group caps at 888), which is the reason; the owner may
  want to know.

## Noticed, not fixed

- `HelpButton.svelte`'s `atEdge` pin is the same 8px gutter as the title bar's Home pin, and it is unchanged. The
  site header (where Help is not `atEdge`) is out of scope.
- The phone tab bar and the two-column foot tabs are out of scope and were not touched.
- The row's own-chip centring keys on `currentPlayerID`. The table page sends an unseated viewer to `/profile`, so
  there is no seatless row to centre.
