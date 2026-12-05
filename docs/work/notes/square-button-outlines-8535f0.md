# square-button-outlines-8535f0 — hand-over note

Branch `claude/square-button-outlines-8535f0`. Built from `square-button-outlines` (deleted). The owner's
rulings of 2026-12-04 (private DECISIONS, Screen anatomy, "The square buttons"): five looks, and every square
button is one of them. **Filled is the step's next move; an outline is anything else you can press.**

## What changed and why

- **Secondary** (`shared/actionButton.css`): no fill, a 1px deep-gold border (`--color-accent`), deep-gold
  words through `--color-text-gold` (so a watcher's copy greys them), hover to `--color-accent-hover`. It used
  to be a field's own box (raised fill, grey border, main-text words); text fields and option cards keep that
  box, so a gold outline now reads as a button and nothing else. The header comment's "THREE LOOKS" is now the
  five looks.
- **Done** (`shared/doneButton.css`): no fill, a 1px `--color-success` border, green words and tick. It also
  sets `font-weight: 400`, because the Prologue and Shake-Up buttons are `.primary.done-btn` and would
  otherwise keep the main button's bold label on a quiet outline. The hover rule still pins it.
  `copy-keeps: own` marks the green words for `watchingColour.test.ts`; a watcher's copy greys the button anyway
  (the `[data-watching]` rule outweighs this one), and a copy never draws it.
- **Submitted** is unchanged in look. Its flex layout moved from `SimultaneousRevealInput.svelte`'s scoped style
  into `actionButton.css` (`.action-btn.submitted`) so the style guide's fifth specimen draws it the same way.
- **The bare button**: `TakeAssets.svelte`'s "Back" is now `action-btn secondary`.
  `shared/buttonVariantGuard.test.ts` fails any `.action-btn` with no variant. It counts a variant word in the
  class attribute, a `class:primary` / `class:secondary` directive (the landing page's submit, the Prologue's
  "I'm done") and a word inside a class expression (Riposte). Shown red on the unfixed `TakeAssets`: the one
  offender it found.
- **Two knock-ons.** `WarSheet.svelte` gave `.action-btn.secondary` the raised-twice fill, which would have
  painted a fill behind an outline: removed (the chips keep theirs). `SuggestionPicker.svelte`'s reroll was a
  hand-made lookalike of the old secondary (grey border, main-text icon, "a plain secondary button" in its own
  comment); it is now `action-btn secondary sp-reroll`, sized square, so it takes the outline, the hover, the
  focus ring and a copy's grey from the shared sheet.
- **Docs.** `STYLE_GUIDE.md`'s Buttons recipe lists the five looks; the piece table rows for `actionButton.css`
  and `doneButton.css`, and the WarSheet line, are updated. `/dev/styleguide`'s Buttons section shows all five
  looks (done and Submitted are new), plus a secondary beside a field and an option card. Comments in
  `app.css` (`--color-border-control-hover` no longer names secondary buttons) and `+layout.svelte` are updated.
- **Tests.** `pieces.test.ts` pins the secondary (no fill, gold border and words, accent hover, none of the
  field's tokens), a watcher's copy greying it, and the done button. Each bites: with the old CSS restored the
  three new tests fail.

## How it was verified

Against this branch's own code (private database, server on :8174; the "before" server on :8173 was `main`'s
build at 0aa625be on the same database and the same parked games):

- `make check-fast`: passes (176 test files, 3563 tests, lint, vet, svelte-check, tracker check).
- The vitest suites for `shared/` and `watchingColour` pass; the guard fails on the unfixed `TakeAssets`.
- 375px screenshots before and after (PR body): the roll's "Commit aid / Pass", the decision roll's "Call
  difficulty vote / Skip vote" (and a watcher's copy of it, the secondary greyed out), Edit on a law, the
  Prologue closing's "Ready ✓", a Shake-Up reaction's "Ready ✓", the Prologue extra-peer's reroll buttons, and
  `/dev/styleguide`'s Buttons.

Not run: **the stacked pair was shot on `/dev/styleguide` only**, not on a live Make Demands leverage form (it
needs the demand to be won first); both draw the same `.step-actions.stacking` CSS. **Spread Rumors' take step
"Back" was not shot** (it needs a made roll and a chosen take option); the guard test and the `class` change are
the evidence there. Playwright e2e against :8174: `shake_up`, `shake_up_copy`, `retinue_pieces`, `profile_tables`,
`chronicle_histories`, `lobby_invite` and `scenes` all pass. `shake_up.spec.ts` asserted the green button's
**fill** and failed on the first run; it now asserts the outline (green border and words, no fill).

## Behaviour changes to look at before merging

- Every `.action-btn.secondary` in the app changes look at once (about 56 places), and every green done button.
- The Prologue track's "I'm done" is `.primary` or `.secondary` by whether the hand is engaged; with the new look
  the two read as filled gold or a gold outline, so the earlier "secondary until engaged" rule still holds.
- The reroll button (above) was not named in the item; it is a button the ruling covers.
- The roll's done button (`roll-footer`) gets its look from `.done-btn.active` with no change in
  `DiceRollPanel.svelte` from here.

## Open questions for the owner

None.

## Noticed, not fixed

- The style guide's "Buttons that act on the spot have no main one. Raise, Lower and Let it stand ..." bullet
  describes the Shake-Up reaction as three secondary buttons; the reaction screen is now a −/+ stepper and one main
  button (round 21). The bullet predates this item and is stale.
- `make check-fast`'s `deadcode` prints `handler/passkeys.go:270: unreachable func: ceremonyStore.pending`; it was
  there before this change.
