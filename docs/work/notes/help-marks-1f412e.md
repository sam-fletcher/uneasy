# Small "?" marks that open Help at the right tab

Branch `claude/help-marks-1f412e`. Client-only: no migration, no server change, so an old tab keeps
working against the new server. The tracker item `help-question-marks` is deleted.

## What changed and why

- **`openHelp(tab, host?)`** (`helpPanel.svelte.ts`). The title bar's "?" still opens on Goal. The request
  now carries the tab and, optionally, the column Help rises over. `HelpButton` copies both when it opens
  and passes `{tab}` to `HelpContent` (which already took the prop; `HelpContent.svelte` is untouched, the
  sibling session is rewording it). The "did the count move" decision is a pure function,
  `answerHelpRing`, so two rings can be pinned without a component: a ring while Help is up opens nothing.
- **`HelpMark.svelte`**, the one mark: the house `HelpGlyph` at 16px in deep gold with
  `aria-label="Help: <topic>"`. The tap box hangs out of its row (the slot is the row's height, the button
  is centred on it), so adding a mark never changes a row's height. Never under 44×24, enforced in the
  component. It carries `data-reads`, so a watcher's copy (copyGuard) lets it open Help.
- **Four marks**: the choosing line (Rankings, "the tracks"); the marginalia label in `AssetCreationForm`
  whatever its words (claim sheet, the Closing's "The title, in your words", and the other screens that use
  the form); an open retinue card's MARGINALIA heading, with the count "1/4" in the secondary shade (torn
  notes count: they still fill their slot, as `canAdd` already reads); and the title of **your own**
  retinue. Another player's title has none (owner, 2026-12-11: it pushed the presence onto a second line and
  put two glyphs side by side), though their open cards keep the MARGINALIA mark and count. The title's mark
  sits beside the `<h2>`, not in it, so the heading's accessible name stays the title.
- **Help over another sheet.** Help and its feedback sheet take a new `above` layer on `RetinueSheet`
  (z-index 100, over the claim sheet's 95/96). The claim sheet provides `() => null` as its sheet host, so
  Help over it covers the whole screen as it does (on two columns, the claim sheet is a centred dialog over
  the whole window); any other sheet's mark passes its own column. For Escape, sheets keep a stack
  (`createSheetStack`) and only the top one answers, **and** the one that answers calls `preventDefault`:
  the stack alone is not enough, because the browser runs a microtask checkpoint between window listeners,
  so Help has already left the stack when the retinue's listener runs and the retinue closed on the same
  key (found by the e2e, not predicted). Back needed no change: the overlay history's depth stack already
  closes newest first.
- "Sheets never nest" amended in its three public places: `docs/STYLE_GUIDE.md` (and a "Help marks" entry
  beside it), the dev style guide page's sheet blurb, and `RetinueSheet`'s header comment.

## How it was verified

Against my own server (`make build`, port 8192, private database), not the shared containers:

- `make check-fast`: passes. Includes `helpMarks.test.ts` (new), cases added to `overlayHistory.test.ts`
  and `sheetEscape.test.ts`, and `disclosure.test.ts` (HelpMark is now a permitted user of `HelpGlyph`).
- `make bite` on each new unit test (each fails with its fix undone): the tab carried by `openHelp`; the
  second-ring guard in `answerHelpRing` (also the overlay-depth cases); the count's "/4"; each of the four
  marks removed, and the choosing mark and the retinue title's mark made conditional; the tap-box floors; the
  Escape stack's `isTop`; `{tab}` reaching `HelpContent`.
- New spec `tests/e2e/help_marks.spec.ts` (7 tests, 375px and two 900px ones). It measures every mark's
  box against every other control on its layer, and the label/heading/title rows' heights against what they
  were. Bitten: without `preventDefault` Escape closes the retinue with Help; without `class:above` Help opens
  under the claim sheet; without the claim sheet's host Help covers a column beside it; a 36px card box
  covers the header and the first note.
- Existing e2e specs that draw what I changed, all passing: `back_dismiss`, `retinue_pieces`, `sheet_swipe`,
  `prologue_screens`, `prologue_claim`, `prologue_slots`, `prologue_copy`, `prologue_peer_track`,
  `rankings_sheet`, `disclosure_rows`, `table_shell`, `asset_new_dot`, `host_festivity`,
  `clandestinely_liaise`, `exchange_courtiers` (102 tests).
- Looked at, at 375px, before (main's e2e server) and after: the choosing screen, the claim sheet's form, the
  Closing's title form, your retinue (title, an open card), another player's retinue, Help over the claim sheet
  and over the retinue; and at 900px Help over the retinue's column and over the claim sheet.

Not run: `make test-integration` (no Go changed). The full e2e suite (only the specs above).

## Behaviour changes to look at before merging

- **The board's 56×36 boxes are 56×28 (the form's label) and 56×24 (an open card's heading).** On the real screens
  the gap to the next control is smaller than the board measured: the card's heading sits in 25px between the
  card's header button and the first note (measured: header bottom 407, first note top 432), and the form's
  label sits 4px above its field. A 36px box covers a control in both, which the spec forbids (the e2e proves
  it for the card), and "no row grows" rules out making room. So each box is as tall as the gap lets it be,
  centred on the label so the glyph stays level with the words. The tap box is thinner than the board drew;
  the choosing line's and the title's full 44×44 fit as planned. The owner kept 28 and 24 (2026-12-11).
- **A watcher's faded copy of the choosing screen shows the mark too**, and it works: the copy draws the
  line as the mover sees it, and the mark only reads (`data-reads`, so `copyGuard` leaves it live). The item
  said the mark shows only on your own turn; in the copy `isMyTurn` is true, so it follows the line.
- A fast double tap on a "?" can land the second tap on Help's scrim and close it (the same for every sheet's
  opener). It is never two Helps and the history stays level; I left the feel alone.
- The Escape key is now marked handled (`preventDefault`) by the sheet that closes on it. Nothing else in the
  app reads that.

- **Review fixes.** The lobby's "Skim the basic rules" row passed `openHelp` bare as a click handler, so it
  would have received the click as its tab and opened an empty Help. The page now wraps it
  (`() => openHelp()`), and `openHelp` itself ignores anything that is not a tab, so any future bare use
  opens on Goal. Guarded by a unit test over every `.svelte` file and an e2e on the lobby row.
- The Escape decision is one function (`sheetAnswersEscape`) with unit tests that fail without the stack
  check or without `preventDefault`; `above` is pinned by unit guards (both sheets in `HelpButton`, the class,
  and its z-index over the claim sheet's). The e2e remain, but CI does not run them.
- The overlap check in `help_marks.spec.ts` is stricter: an overlap over 0.05px fails (no more 0.5px
  tolerance), and a grid of points inside each box must hit the mark, which also sees tap areas stretched
  by `::after` (`.select-tap`, `.m-tap`). The form label's 28px box clears its field by 0.5px; at 24px
  there would be 2.5px.

## Open questions for the owner

None. The owner kept the 56×28 (form label) and 56×24 (card heading) boxes rather than growing both rows to 56×36 (2026-12-11).

## Noticed, not fixed

- `HelpMark` takes the host of the component it is declared in (`useSheetHost()`), so a mark on an inline
  screen in a column opens Help over that column; the title bar's "?" opens over the page's primary column.
  On two columns with the Public Record on the left these can differ. No decision was asked for, and every
  mark inside a sheet matches the sheet under it.
- The claim modal has no Escape handler of its own (only Back and its ✕/Cancel close it); not in scope.
