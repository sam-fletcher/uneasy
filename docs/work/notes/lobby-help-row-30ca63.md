# Lobby "Skim the basic rules" opens the Help panel

## What changed and why
The lobby inlined the whole `HelpContent` in a caret disclosure, duplicating
the Help panel. It is now a `ChecklistRow` with `action="navigate"` (the `›`
arrow, like Tones) that opens the real Help sheet. House rule: a caret expands
here, an arrow opens a panel elsewhere.

- `lib/helpPanel.svelte.ts`: `openHelp()` bumps a counter; `HelpButton` watches
  it and sets its own `open`. One sheet, still owned by `HelpButton` (so phone
  Back via `RetinueSheet` and Help → Feedback work unchanged). A counter, not a
  boolean, so a second request after closing still registers.
- `LobbyView`: new `onOpenHelp` prop (wired like `onOpenTones`), subtitle
  "Also under the ? at the top right.", gold "?" kept via `glyph="help"`.
- Dead code removed: inline `HelpContent`, `.primer-cue`/`.help-cue`,
  `onFeedback`, the table page's `lobbyFeedbackOpen` sheet and its
  `FeedbackForm` import, and `HelpContent`'s `panel` mode (it is now only ever
  in the sheet).
- Rule widened narrowly: the "?" marks an explainer — a `HelpDisclosure`, or a
  navigate row that opens the Help panel. `disclosure.test.ts` allow-lists
  `LobbyView` for `glyph="help"`. STYLE_GUIDE updated (caret/arrow table,
  component table, Local help).

## How it was verified
- `make check-fast` passes; new unit test for the row in `lobbyShakeupEnd.test.ts`.
- Own server + private DB, Playwright at 375px as facilitator and guest: row
  shows "?" and `›`; tap opens exactly one Help sheet; Back closes it;
  Feedback opens from inside it; no console errors. Screenshots in the PR.
- Did not run: integration suite (no Go changes) or e2e specs.

## Behaviour changes to look at before merging
- Tapping the row no longer expands in place; it opens the sheet over the Play column.
- The "reopen it from the top right" cue text is now the row's subtitle.

## Open questions for the owner
None.

## Noticed, not fixed
- `HelpButton` is imported but unused in `routes/table/[id]/+page.svelte`
  (the title bar mounts it).
