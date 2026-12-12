# Asset peeks: tap an asset's name to read its card

## What changed and why

An asset's name in text now opens a small read-only card anchored to it (DECISIONS "Asset peeks").
The case that started it: the Prologue's take step asks you to write about another player's asset,
and reading it meant leaving the claim sheet.

- **Which names press.** `AssetName` presses when it is given an `id` the table holds, and it is
  not inside a control or a set piece (`lib/assetPeek.ts`). "Inside a control" is told explicitly:
  `Chip`, `OptionCard`, a chat span's header and a finished step's row provide it by context; a raw
  control passes `inControl`. A source guard fails a name with an id inside a raw control.
- **Ids threaded** for this item's screens: the claim sheet's question, hint, track line and
  preview rows; chat bylines, a Does line's name and @-mentions; `MainCharacterNote`. Call sites
  that already passed an id press with no change.
- **One card layer per surface.** The table page renders one and each sheet renders its own inside
  its dialog, so the claim sheet keeps the typing. Every close path goes through `closePeek()`.
- **The two take-step fields are no longer `<label>`s** (a press on a name would also focus the
  box). The question and hint are spans tied with `aria-labelledby` / `aria-describedby`;
  `TakeNoteField` was extracted so that is testable.

### Where I chose, within or beyond the spec

- A tap on a sheet's scrim with a card open closes only the card, as Escape and Back do. The tap's
  click is swallowed.
- The card closes when its name scrolls; it does not follow.
- Opening from the keyboard moves focus into the card. A tap or click leaves focus where it was,
  so a phone keyboard stays up.
- On a sheet, which already uses the raised fill, the pressed name lifts onto the raised-twice fill.
  Without that the ruled lift could not be seen there.
- A card with no notes and no readable secrets says "No marginalia recorded."
- The sheet tells its card layer where its scrim is; a capped card opened from the keyboard focuses
  its scrolling part; Tab off the name closes the card.
- The solid underline (hover, pressed, open) is at full strength, as the design board drew those
  states, not the half-strength mix of the resting dots.
- Every `{@render}` inside a raw control is wrapped in `<InControl>`, so the source guard can require
  it without knowing what a snippet holds.
- The title line draws no succession crown: the ruling lists the marks, and it is not one of them.

## How it was verified

- `make check-fast` passes.
- New unit tests each shown to fail with their code broken (`make bite`); the widened source guard
  listed 14 unmarked renders before they were wrapped.
- e2e against a server built from this branch: the whole suite passed (429). A focus ring on the
  capped card's scrolling part came after that run; `asset_peek`, `back_dismiss` and `sheet_swipe`
  passed with it.
- Each e2e guard was seen to fail: the name's press and the card's Escape with
  `preventDefault`/`stopPropagation` removed; reopening, the scrim's click trap, a hidden name and
  the capped keyboard scroll against the build from before those fixes; Tab, the scrim tap, the
  long-press and scrolling away against a build with each broken.
- The claim sheet has no Escape handler of its own, so "Escape closes only the card" cannot fail
  there; the message-editor spec is the one that tests it.
- Looked at 375px before and after, and at 1280px: the take step, Exchange Courtiers for the actor
  and a watcher, scene chat, a destroyed asset's card, a card flipped above its name.
- Reduced motion (the fade turns linear) has no test.
- **Not run:** a real phone. The keyboard-up case is a 375x367 viewport, so `visualViewport` under
  a real iOS or Android keyboard is untested.
- No Go code changed, so the integration suite was not run.

## Behaviour changes to look at before merging

- Every name that already had an id now wears the dotted underline, not only the ones on this
  item's screens.
- Those names are `role="button"` and tab stops.
- A card open in the chat closes when a new message scrolls its name. A layout shift with no scroll
  leaves it where it was.
- A press outside that lands on a control closes the card and also presses the control.
- On a wide screen the card is kept inside the window, not inside its column.

## Open questions for the owner

None.

## Noticed, not fixed

- For `asset-peek-ids`: the Prologue's preview rows in `PrologueView` still pass names only.
- For `asset-peek-ids`: the card is drawn inside a sheet's swipe area, so once a retinue sheet holds
  a pressable name, a downward swipe on its card could drag the sheet. `sheetSwipe.ts` would need to
  leave touches that start on the card alone. No sheet with a swipe holds such a name today.
