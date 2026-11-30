# Finished lines: one line, cut ones open on tap

## What changed and why

The owner ruled (2026-11-30) that a finished step is always one line. Plans like the duel pile up five
or more of them, and a line each keeps them a list to scan. Until now a long line was cut with an
ellipsis and the rest was lost (only the preparation line wrapped; PR #164 found the duel's bouts line
losing its tie clause to the cut).

- `FinishedStep.svelte` measures its own text where it renders (`plans/shared/lineFit.ts`: `scrollWidth >
  clientWidth` read as if the text were one line, re-checked by a `ResizeObserver`, a `MutationObserver`
  on the words and `document.fonts.ready`). A line that is cut becomes the same disclosure a line with a
  `detail` already was: a real `<button>`, the `RowMark` caret, `aria-expanded`, `tapRow.css`. A line that
  fits and has no detail stays a plain `div` and presses nothing.
- **A cut line opens in place** (the coordinator's call, replacing the owner-brief's "whole text first in a
  body beneath"): the same row stops cutting and wraps to its whole text, the first line staying where it
  was, and a `detail`, if any, opens beneath. The words are drawn once; a repeated body showed the first
  half twice and a screen reader read it twice. The owner may overrule this: it is in the PR's "For the
  owner".
- If the window grows until an open line fits, it closes and becomes plain. If its button held focus, focus
  moves to the line's own step (`tabindex="-1"`), never `<body>`.
- The `wrap` prop is gone, with its uses in `ResolvingCard.svelte` and the styleguide page.
- `ResolvingCard` and `MakeWarPanel` each had a long-note branch (a `FinishedStep` with a `detail` that was
  the same quote, picked by a 40-character guess). Each is now one plain `<FinishedStep>`; the measuring
  decides. The `.step-quote` rule they used is gone from `planPanel.css`.
- **Two places that put a finished line under the heading** (owner, 2026-11-30: finished lines sit above the
  open step's heading, never under it):
  - Make War's casus belli was a `FinishedStep` at the top of the war panel, which the page draws *under* the
    step heading. It is now `QuotedText`, labelled "<declarer>'s casus belli", centred (so it reads the same
    in the takeover and in the war sheet; a very long note wraps inside the quote's 320px).
  - Make Demands' draft drew a finished line per pick inside the open step. Those lines are deleted; "N of 4
    picked" stays.
- `BoutsLine.svelte`'s header comment no longer carries the answered question. Its tie sentence stays a
  `detail`: it adds to the line.
- `STYLE_GUIDE.md`: the finished-step row, the preparation-line note and a new "A finished step is always one
  line" paragraph. The answered question (`finished-line-wrap-or-cut.md`) is deleted.

Why measuring rather than a length guess: the width is the device's. At a 424px desktop play column the
preparation line is still cut, but a 54-character note is plain there and cut at 375px.

The measuring is judged in the state the player sees. A plain line that overflows becomes a button (which has
less room, so it stays cut); a button whose text fits becomes plain. No flapping: "fits with the caret"
implies "fits without it".

## How it was verified

Against my own build (private database, server on :8197):

- `make check-fast` (2717 unit tests), and the whole Playwright suite on this build: 273 passed, 4 failed, and all four fail on `main` too (below). `make_war`, `make_demands`, `propose_duel`, `disclosure_rows` and `play_steps` were re-run after the last CSS change: 63 passed.
- Unit: `lineFit.test.ts` runs `isCut` on fake elements with the browser's behaviour (a shut line is as wide
  as its words; an open, wrapped one is only as wide as its box): fits, cut, an open line still reads cut,
  an open line notices the room has grown, and the line's own `white-space` is put back. `steps.test.ts`
  renders `FinishedStep`: a fitting line with no detail is plain, a line with a detail is a shut button and
  opens to the detail with the words drawn once, no `wrap` class. The suite has no DOM, so a cut line
  becoming a button is pinned by the e2e spec, not here.
- `tests/e2e/finished_lines.spec.ts` at 375px on a real Make Demands past its roll, as all three players:
  every finished line is one line; each cut one is a button with a chevron that opens in place (wraps, one
  copy, no second body); a line with a detail keeps one line and opens the detail; the preparation line is cut
  with an ellipsis, keeps a 44px target and opens and shuts by keyboard; a note cut at 375px is plain at
  1400px; **an open cut line closes when the window grows until it fits, and a focused button's focus lands on
  the line's step; an unfocused one leaves focus alone**.
- `propose_duel.spec.ts` (the tie test): the bouts line is cut at 375px, opens in place to its whole words,
  and the tie sentence sits beneath them.
- **Bites:** with the measure forced to "never cut" the first three e2e tests fail; with the refocus removed
  the focus test fails; restored, all pass.
- Casus belli: `planPanelsC.test.ts` renders it through `QuotedText` and not `FinishedStep` for three viewers,
  nothing when empty, and a long note held to the quote's width. The draft: no `.done-step` in its section (and
  the old watcher assertion for the pick line is changed to say there is none). e2e (`make_war.spec.ts`,
  `make_demands.spec.ts`): the casus belli under the step heading, centred, no sideways scroll, in the takeover
  and in the sheet for a participant and a bystander; the draft at 0, 2 and 4 picks as picker and watcher. Both
  new e2e tests fail against `main`'s build and pass on this one.
- Screenshots at 375px in the PR: actor with a line opened, a cut Make War note before and after, and the
  bouts line after a tie, cut then opened.

Did **not** run: the integration suite (no Go code changed).

## Behaviour changes to look at before merging

- A cut line is 44px tall with a caret (a plain one stays 32px), so a run of finished lines is no longer all
  one height at 375px. That is the owner's rule in practice.
- The preparation line at 375px (the one that used to wrap onto two lines) is cut: "gale prepared Make
  Demands against finn's See…" and opens in place to the whole of it.
- An opened cut line grows the row and pushes what is under it down; the open step's heading moves.

## Open questions for the owner

- **The draft's picker no longer sees what has been taken.** The owner's reason was that the cards already
  show it, which is true for a watcher (their mirror keeps four cards, a taken one reading "Taken by ..."),
  but the picker's own list holds only the options still on offer. With the lines gone, at 2 of 4 the picker
  sees two cards and "2 of 4 picked" and nothing about who holds the other two. Do you want the picker to see
  the taken cards too (greyed, "Taken by ..."), as the watcher does? Not built; one line of design.

- In place (the row wraps) or a body beneath that repeats the text? Built in place; see above.

## Noticed, not fixed

- Four e2e tests fail on `main` too, so not from this change: `sheet_swipe.spec.ts` "Help's own scrolling tab panel is protected like the sheet body" (times out), and in `styleguide.spec.ts` three chip tests (`getByRole('button', { name: 'Aid', exact: true })`
  now matches a second "Aid" chip, `.chip.theirs`, so the locator is ambiguous). Not touched here.
