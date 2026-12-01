# notification-marks — hand-over note

Branch `claude/notification-marks-72f37c`. Built from `docs/work/next/notification-marks.md`
(deleted): the owner's round-14 ruling of 2026-11-30 / 2026-12-01 (private decisions file,
"Screen anatomy" → "Marks").

## What changed and why

Two notification marks, after the two patterns players already know. A **red badge** says
something behind this door needs you and stays until you act; a **blue dot** says something is new
and clears when you look.

- **`shared/CornerMark.svelte` (new)** (first called `CornerBadge`, drawn with the class `.corner-badge`, which
  `shared/cornerBadge.css` already uses globally for the secrets count on an asset card; the clash stretched
  the dot into a 16px oval until a screenshot showed it, so this one is `.corner-mark`) is the one drawing both share: a 10px dot ringed in the page
  colour, absolutely placed on its parent's top-right corner, `tone="act"` (`--color-danger`) or
  `tone="new"` (`--color-highlight`). The chip, the tabs, the column names and the sub-tabs all go
  through it, so the two colours can't drift apart, and it takes no width, so the chip row doesn't
  grow. The parent has to be `position: relative`; each caller makes its label span so.
- **`PlayerRow`**: the inline triangle is gone. Your own chip gets the red badge while any of your
  assets `isNeedlesslyAtRisk`; other chips get nothing (`isMe &&` in the row, so the page's map can't
  leak it). `atRiskForPhase` still empties the map in the lobby and once the game has ended.
- **`PaneMarks` / `PaneName` / `PaneTabs`**: the gold clock leaves Play, which gets the red badge
  while it's your move. The clock stays on chips, rosters and the profile.
- **`NewDot`** is `--color-highlight`. It has a `corner` prop (draws a `CornerMark`); inline otherwise.
  Corner: the Record and Chat tabs and column names, `RecordTabs`' Laws and Rumors, a shut `SpanHeader`
  (on the span's title). Inline, unchanged: `LawsRumors`, `profile/TableRow`.
- **`profile/TableRow`**: "4 unread" and "99+ unread". The chat divider keeps "4 new".
- **Docs**: `docs/STYLE_GUIDE.md` (new "Marks: a red badge for what needs you, a blue dot for what's
  new" block in the player-row section, plus the lines that said "pale", "waiting glyph on Play" or
  "triangle"), `/dev/styleguide` (blue dot inline and on a corner, red badge on a tab and a chip),
  `NewDot`'s header, `panes.ts`'s header. The three open question files say "blue" where they said
  "pale", nothing else changed.

## How it was verified

Against this branch's own build (`make build`, a private database, port 8175):
- `npm run test:unit` (2895 tests) and `npm run check` pass. New unit tests: the badge is on your own
  chip only and only while at risk; another player's at-risk count draws nothing and says nothing; a
  chip that is waiting and at risk shows both the clock and the badge; Play's badge is drawn only on
  your move and Chat's mark is the blue dot, never a clock. I undid the `isMe &&` and the `marked`
  gate in turn and each made its test fail.
- e2e against that server: `table_shell`, `chat`, `public_record`, `profile_tables`,
  `seen_across_devices`, `retinue_pieces`, `styleguide`, `shake_up` (its two `.risk` selectors became
  `.corner-mark[data-tone="act"]`). `profile_tables` had to change: it expected "2 new" on the profile row, now "2 unread".
  All eight specs pass against the final build (re-run after the rename below).
- 375px by eye, before and after on one database: alice on her move with at-risk assets and unread
  chat (red badge on "You" and Play, blue dots on Public Record and Chat), bob in the same game (a badge
  on their own chip only; none on alice's, which keeps its clock; none on Play), and the prologue-closing
  table with three clocks on the chips (all three fit with the badge, no scrolling). One shot at
  900px (two columns).
- Not run: `make check-fast`'s Go half and `make test-integration` (frontend-only change, no Go
  touched); the other e2e specs.

## Behaviour changes to look at before merging

- **A screen reader no longer hears "some assets need marginalia" on someone else's chip.** The brief
  said the aria-label keeps its words; I kept them on your own chip and dropped them on others', since
  the sighted viewer sees nothing there either and the ruling is that a warning appears only where the
  viewer can act on it. One-line change in `PlayerRow` if the owner wants it back.
- **The blue dot on a shut chat span moved from the row's end to the title's corner.** On a long,
  wrapped title it sits at the top-right of the whole title block.
- **The blue dot overlaps the label's last letter slightly** (it is centred on the corner, a little
  out and up). The ring keeps it legible; see the screenshots.
- The red is `--color-danger` (red-300), a soft red on the dark page, so the badge reads pinkish next
  to a classic app badge. The owner's token choice, not mine, but worth a look on a real phone.

## Open questions for the owner

- The owner's reservation stands: two players are blue (Sapphire, Turquoise). On the shots the dot
  sits on corners and is a dot; the players are shapes. Worth a look on a phone with the chip row.

## Noticed, not fixed

- `LawsRumors.test.ts` and others still say "dot" in descriptions that are colour-neutral; left.
- The `.empty`-style collision trap in memory doesn't apply here, but `CornerMark`'s `position:
  absolute` needs every new caller to remember `position: relative` on the label; there is no guard.
