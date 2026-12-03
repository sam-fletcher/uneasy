# A copy's text boxes are readonly; the preparation forms' pasted comment and source pins tidied

Branch `claude/copy-readonly-tidy-33b364`. No tracker item: the owner approved all three pieces from the
review of #254 (2026-12-02). Read first: `notes/prep-copy-mechanical-1cf976.md`.

## What changed and why

1. **`copyGuard.ts` makes a copy's text fields `readonly`.** #254 removed the forms' native `disabled`, so a
   copy's textarea became focusable and a tap on a phone raised the keyboard for typing the guard swallows.
   `markInert` now also sets `readonly` on a text-entry control the guard blocks (`textarea`; `input` of type
   text, search, number, email, url, tel, password, or none) and marks it `data-copy-readonly`. When the
   copy goes (or the control is no longer blocked), only a `readonly` carrying that mark is removed, so a
   field readonly for its own reasons keeps it. `blockedInCopy` still decides what is blocked, so a viewer's
   own move (`data-watching='off'`) stays editable; checkboxes, radios, buttons and selects get nothing.
   It applies to every copy, resolution and preparation alike. Selecting and copying out of a readonly
   field still works (the guard already let chords through). *Rejected:* putting `readonly` on the forms
   themselves: twelve places to forget, and resolution copies would still have it open.
2. **The pasted comment.** The five-line comment above `const readOnly = ctx.readOnly` was verbatim in all
   twelve `PrepForm.svelte`. Its content already lives in the `readOnly` doc in `plans/types.ts` (it says the
   same: draft instead of local state, never emit or submit, picks grey, controls inert through copyGuard,
   every word the preparer's), so each form keeps a one-line pointer to it. The `currentPlayerID` is the
   preparer note, repeated in duel, rumors and war, is deleted: `types.ts` documents `currentPlayerID`
   as the screen player already. The one-line "a copy's button is inert; this is the belt" above each submit
   guard is verbatim in all twelve too; left, because it sits on the line it explains. No code changed.
3. **Source pins.** Each pin in the #254 tests is now a behaviour test where one can see it, and stays a pin,
   with a comment saying why, where none can. Details below.

### The pins, one by one

| Pin (before) | Now |
|---|---|
| Forms carry no `isFocusPlayer` / `viewerID` / `focusPlayerID` | **Behaviour** (`prepCopy.test.ts`): each form renders for alice, bob and carol from a context where reading those three throws. **Pin kept too**, for reads inside effects/handlers, which a render never runs |
| Forms have no `disabled={readOnly` | **Behaviour**: a copy of each form has no natively disabled `fieldset`/`textarea`/`input`/`select`. **Pin kept** for the submit button only: in a server render it is natively disabled whatever the viewer (no local state), so a `disabled={readOnly…}` on it cannot be seen |
| Submit guard `if (readOnly \|\| prepBusy)`, emit effect, draft-read effect (×12) | **Pins kept**: handlers and effects don't run in `svelte/server`, and e2e `prep_copy` drives one form (Courtiers), not twelve |
| `PlanPanel.emitPrepDraft` refuses a non-focus viewer | **Pin kept**: a function a render never calls |
| Courtiers hands `MainCharacterNote` `{currentPlayerID}` | **Pin kept**: the target peer is set by an effect from the draft |
| Finale notice / ineligible reasons read `isScreenSubject` | **Pins kept**: they sit behind `PlanPanel`'s client-loaded eligibility, never drawn on the server; no e2e game is in the finale state |
| `PlanPanel` publishes `ctx.currentPlayerID` as the screen player | **Removed**: `PlanPanelScreenPlayer`'s resolving-branch render already fails without it |
| `PlanPanel`'s prep wrapper is `<div data-watching={prepWatching} use:copyGuard={prepWatching}>` (in `liaise/PrepForm.test.ts` and `watchingCopy.test.ts`) | **Removed**, now e2e `prep_copy`: the watcher's step is `data-watching="true"`, the preparer's `"false"`; the copy's box is `readOnly` and `aria-disabled`, the preparer's isn't; the Prepare button is not natively disabled in the copy. The `prepWatching = !isFocusPlayer \|\| …` line stays pinned (the heading-says-live case for a non-focus viewer has no state a test can reach) |
| `screenCopyOf({ resolving: resolvingPlan != null, … })` call in `PlanPanel` | **Pin kept**: the prep block isn't drawn on the server |
| `LazyPlanPanel` publishes the screen player | **Pin kept**: its panel is an async import |

## How it was verified

Against my own server (`:8176`, private database `uneasy_claude_copy_readonly_tidy_33b364`) and in-process:

- `make check-fast`: passes.
- e2e (187 tests, own server): `prep_copy seek_answers spread_rumors clandestinely_liaise chronicle_histories
  host_festivity make_war make_demands propose_decree propose_duel make_introductions exchange_courtiers
  spread_propaganda plan_rows play_steps scenes retinue_pieces main_character_give_away reaim`.
- `copyGuard.test.ts` (+5): marked (every text-like type), unmarked when the copy goes with a pre-existing
  `readonly` kept, `data-watching='off'` field untouched, checkbox/radio/button/select not given it, nothing
  set before the copy is on.
- `prepCopy.test.ts`'s attribute normalisation holds unchanged: `readonly` is added in the browser by the
  action, never in a server render, so no normalisation was needed (confirmed: 86 tests pass).
- 375px (Playwright, own server, rowan/sable/tamsin dev game, sable as the watcher): a resolving text step
  (Seek Answers, "Your research") and a preparation copy (Exchange Courtiers' notes). Both show
  `readOnly === true`, `aria-disabled="true"`, `data-copy-readonly` present. The "before" is the same page with
  `readonly` taken off in the page (no CSS targets `readonly`; checked with grep), because a separate
  base build would add nothing: resolution **pixel-identical**; preparation 36 pixels differ, by at most 2/255 of
  a channel, scattered across the page (not at the box), and two consecutive shots of one state are identical,
  so it isn't capture noise, but it is far below visible. A tap still gives a readonly field *focus*
  (focus alone raises no keyboard); `readOnly` is what stops typing and the keyboard.

### Proof each replaced pin bites

Each break made once on `seek/PrepForm.svelte` (or the file named), watched fail, restored:

| Break | Fails |
|---|---|
| markup reads `ctx.isFocusPlayer` | "no read of isFocusPlayer…" (Seek) **and** the same-markup test, as well as the pin |
| `<fieldset disabled={readOnly}>` | "nothing a viewer types into is natively disabled" (Seek), plus the pin |
| `<textarea … disabled={readOnly}>` | the same test, plus the pin |
| `PlanPanel`: `provideScreenPlayer(() => null)` | `PlanPanelScreenPlayer`'s "draws the red on the copied player's own at-risk card" (and the removed pin) |
| `PlanPanel` prep wrapper `use:copyGuard={false}` (rebuilt) | e2e `prep_copy`: "the copy's box is readonly" |
| `markInert` never sets readonly | three `copyGuard.test.ts` tests |

Not broken separately: the `data-watching` attribute half of the wrapper pin (the e2e reads it directly). The
one-line pins that stayed were not re-proved: they are unchanged.

**Did not run:** `make test-integration` (no Go changed), the rest of the e2e suite, a separate "before" build.

## Behaviour changes to look at before merging

- Every copy's text box now has `readonly` while the copy is on: on a phone a tap puts focus in it but raises no
  keyboard. No pixel moved. Any field a viewer is meant to edit inside a copy must sit under
  `data-watching='off'` (the host's earned makes already do); one that doesn't would now be uneditable, and
  the guard already swallowed its typing.
- A copy's text fields briefly lack `readonly` until the action's first sweep (a microtask after the node
  mounts, or after controls arrive): sub-frame, and typing is swallowed throughout.

## Open questions for the owner

None.

## Noticed, not fixed

- Source pins remain for the three form behaviours a server render can't run (submit guard, draft relay,
  emit). Seeing them without a source read needs a DOM test environment (jsdom/happy-dom is not in the
  project) or an e2e that drives all twelve forms rather than Courtiers.
- The one-line "A copy's button is inert (copyGuard); this is the belt…" comment is still repeated in the twelve forms.
