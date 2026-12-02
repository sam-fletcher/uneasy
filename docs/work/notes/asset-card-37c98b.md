# One asset card everywhere — hand-over note

Branch `claude/asset-card-37c98b`. Item: `docs/work/next/asset-card.md` (deleted by this PR).

## What changed and why

The owner ruled (rounds 17 and 18, 2026-12-01) that an asset is drawn by one card everywhere. The
retinue's tiles, the picker card and the creation form each drew one differently. Now:

- **`AssetCardSelectable.svelte` is the card in every mode.** Shut it is one row: the owner's shape (where
  shown), the type glyph, the name (wraps, never cut off), then star, orange die, eyes, the note mark with
  the count of *intact* notes, and the caret. No type word anywhere; "Leveraged" is the labelled die;
  "Destroyed" stays a word under the name. The count/caret go red only where `atRiskMark` allows it.
  New props: `open` (bindable), `atRiskMark`, `showOwner`, `sectioned`, `actSlot`, and snippets `lead`,
  `noteEditor`, `afterNotes`, `secrets`, `foot`, `nameEditor` plus `onEditNote`/`editingNoteID`, so the
  retinue edits in place inside the same frame. Every existing caller keeps working unchanged.
- **`RetinueView.svelte` is rebuilt on the card.** Open card: MARGINALIA (tap a note to edit, "+ Add a
  marginalia", red with its reason when at risk), SECRETS (eye per readable secret, "N more, hidden from
  you", "+ Write a secret"), foot row (✎ Rename left, ☆ Make main character right). Someone else's
  retinue is the same cards with no editing and no red.
- **The swap is pick, then commit.** "Make main character" opens the main character's card (scrolled into
  view, the peer's card shuts) in the card's pick-a-note mode; "Swap main character" commits, with the
  note named under it; the last-note warning stays; the closed message is unchanged outside the window.
- **Top of the sheet** in the round-18 order: title row (presence beside the title on someone else's sheet
  only), reminders line, one status line "X/Y leveraged assets" + "Sets next scene", the reworded at-risk
  notice, the unboxed rank strip.
- New shared `shared/cardLines.css` (the lines inside an open card). New class names grepped across
  `shared/*.css` first: `.card-lines`, `.card-line`, `.card-line-btn`, `.card-foot`, `.card-line-glyph`
  were unused.

## How it was verified

Against **this branch's own server** (`:8163`, private database `uneasy_claude_asset_card_37c98b`):

- `make check-fast` (see PR for the result), vitest 3,027 tests, `svelte-check` clean.
- `make test-integration-run RUN=TestMainCharacterSwap` on the private DB, including the new
  `TestMainCharacterSwap_RepeatedRequestTearsOnce`. Bite check: making the old main character keep its flag
  after a swap makes it fail.
- e2e against my server: `retinue_pieces` (three specs rewritten or new: your retinue, someone else's, the
  swap with a double tap that tears once), `scenes`, `make_war`, `shake_up`, `styleguide`,
  `chronicle_histories`, `table_shell`, `rankings_sheet`, `disclosure_rows`, `prologue_claim`,
  `host_festivity`.
- 375px screenshots, before (main, the dev stack on `:8080`) and after: your retinue shut / open / adding /
  editing / a note torn under the editor / renaming / writing a secret / the swap (pick, commit, last
  note, closed window); someone else's retinue waited on and not, with the crown and the eyes; own 0/Y;
  scene setup (shut and open), the scene details panel, the leverage dice roll, a plan's card picker, the
  Shake-Up picker and spend card, the style guide's pieces.

Did **not** run: the war cost form's *break* mode and the other plan pickers in marginalia-pick mode as
screenshots (not reached by hand; `make_war` e2e covers the form's behaviour and the style guide's
pick-a-note specimen shows the card); the full e2e suite; a real device.

## Behaviour changes to look at before merging

- Marginalia lines in **every** picker are now body-size main-text lines with hairlines between them
  (the board's open card), not 14px secondary bullets; a torn count no longer reads "2 / 4".
- In pickers the red at-risk count stays on any asset (as built), as the board drew it; in the retinue it is
  your own cards only. The item said "your own cards only" everywhere; say if pickers should follow.
- The open card's add line reads "— one break could destroy **them**" for a peer and "**it**" otherwise (the
  board said "her"; the at-risk notice uses it/them).
- A destroyed card keeps the warm piece border with faint words (the board), where the old tombstone had a
  dashed grey one.
- Renaming no longer saves on blur (tapping Cancel would have saved first). Escape in the retinue's editors
  now cancels the editor without closing the sheet (and the typed words).
- **Two at once.** *A double tap on "Swap main character"*: the button is disabled and `confirmMcSwap`
  returns early while a request is in flight, so one request goes out; the route itself does not *refuse* a
  second (it is idempotent on the tear: the old main character has lost its flag, so nothing is torn), but it
  does post a second "main character" log line — `next/main-character-swap-repeat-request.md`. *A break
  landing on the note being edited*: the editor is keyed to the note's id, stays open with the typed words,
  shows the struck note above it and a notice ("torn while you were editing it … your words are still
  here"), and Save is disabled; Cancel is the player's. Same for a destroyed asset under an open add field.
- **Shared CSS.** `rankStrip.css` (the one rule) lost its box and fill for a line above and below, so
  **Help's example strip changed too**. The Help-panel board that is running may restyle it later.
  `--color-surface-sunken` is now used only by the update banner.
- Frontend only, no API shape changed. A tab on old code keeps the old tiles until it reloads.

## Review round (coordinator, 2026-12-01)

- **A swap whose main character is destroyed or changed under it is cancelled** (`mcSwapStale` in
  `mainCharacterSwap.ts`, run in an `$effect`): with no card in pick mode nothing on screen would end it.
- **Swap versus an open field: I disabled the buttons, not cancelled the field.** "Make main character" is
  off while any note, add, rename or secret field is open anywhere (`editingBusy`), so nothing typed is
  lost; `startMcSwap` checks the same.
- **A card holding a live field stays open** (`holdOpen`), so shutting it can't hide the "torn while you
  were editing" notice.
- **Secrets on a destroyed asset stay hidden**, deliberately. The old tombstone had `pointer-events: none`
  and showed only a passive count ("secrets lost with this asset"), never the text; the section would be
  new, not restored. The shut row's eyes still say how many it held.
- The die is not drawn on a destroyed card; the eyes are secondary and the "N more, hidden from you" line
  faint; the foot's outline star is deep gold (the boards).
- Tests that bite, each shown to fail with its fix removed: the stuck swap, the double tap (counted on the
  wire with two taps in one task, so only the handler's guard can drop the second), rename-on-blur.
  New e2e: in-place note edit and save, a break landing on the edited note, Escape in the three editors,
  writing a secret, the closed-window message, the swap vs an open field.
- The Go note about the repeated request is re-checked against #219 (`TestMainCharacterChoice_
  ReassertingYourOwnIsANoOp`): re-asserting is a 200 no-op in the gate, but `UpdateAsset` still posts the
  line (counted: two `asset.main_character` posts), so the item stands.
- Screenshots of break-a-note mode: the war cost form and Host Festivity's break-yourself picker.

## Open questions for the owner

Each is a file in `docs/work/questions/`:

- `picker-at-risk-whose-cards.md`: red on another player's card in pickers (the board draws it; the
  ruling's wording says own cards only). The style guide describes what is built.
- `add-line-pronoun-for-assets.md`: "them" / "it" in the add line where the ruling's example says "her".
- `leverage-chip-and-die-on-a-committed-card.md`: leverage mode shows the locked chip and the orange die.

## Noticed, not fixed

- `docs/work/next/help-panel-polish.md` says the rank strip in Help is boxed; it no longer is (the item is
  another session's file, so I didn't edit it).
- Help's retinue figure still draws the old 2×2 marginalia tiles (`marginaliaTile.css` stays for it).
- Escape in `SuggestionPicker` / other sheets' fields: `next/retinue-escape-closes-the-sheet.md`.
- Repeated swap request double-logs: `next/main-character-swap-repeat-request.md`.
