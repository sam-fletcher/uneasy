# Preparation and the Refresh row: a watcher's copy is drawn through copyContext

Branch `claude/prep-copy-mechanical-1cf976`. Item: `next/prep-copy-reads-the-watcher.md` (deleted).

## What changed and why

Round 16 says every player sees one screen: a copy of the first waiting player's own screen, in their
words. While a plan resolved that was mechanical (`PlanPanel` drew it through `copyContext`); in preparation
and the Refresh row each `plans/*/PrepForm.svelte` hand-built a read-only mirror from `readOnly` and
`focusPlayerID`, and `ctx.currentPlayerID` stayed the watcher. Three bugs came out of that in one day: the
at-risk red (#247), the main-character line (#241) and the Explosive Finale notice saying "their".

- `lib/plans/copyContext.ts`: `screenCopyOf` decides whose screen a viewer is drawn: the first waiting
  player while a plan resolves (as before), the **focus player** in preparation and the Refresh row for
  every viewer who is not the focus player. `isScreenSubject` says "you" for the screen being drawn.
- `PlanPanel.svelte` calls them, so a non-focus viewer's preparation form gets `currentPlayerID` = the
  preparer, `viewerID` = the real viewer, `copy: true`. The preparation step's `data-watching` /
  `copyGuard` switch is now also true for every non-focus viewer whatever the heading says (`prepWatching`):
  the forms' native `disabled` is gone, so that switch is the only thing keeping a copy still.
- `screenPlayerOf` is removed. The screen player is `ctx.currentPlayerID` in every phase; the two providers
  stay as transport (the Refresh picker is a snippet drawn inside `PlanPanel`; takeovers mount panels from
  `LazyPlanPanel`). #241's `focusPlayerID` pass in Exchange Courtiers is back to `currentPlayerID`.
- The prep forms lose their watcher branching where the copy now gives it (list below). `CardPicker` and
  `DifficultyList` gained a `theirs` prop (defaults to `readOnly`) so a form can grey a pick without also
  making the card natively `disabled`: `.card.disabled .count` was greying the at-risk red in the copy.
- Words that followed `isFocusPlayer` in `PlanPanel` now follow `isScreenSubject`: the finale notice and the
  ineligible rows' reasons ("You can't prepare…") read as the preparer's own screen does.

### Every `readOnly` / `isFocusPlayer` / `focusPlayerID` / `currentPlayerID` use in the twelve prep forms

| Use | Forms | |
|---|---|---|
| `const readOnly = ctx.readOnly` | all 12 | **kept**: decided from the real viewer; says "I read the draft, I don't own the state" |
| Draft-read effect (`if (!readOnly) …prepDraft`) | all 12 | **kept**: a watcher renders `prepDraft`; only the preparer has local state |
| Emit effect (`if (readOnly) return` before `emitPrepDraft`) | all 12 | **kept**: only the focus player emits |
| Submit guard `if (readOnly \|\| prepBusy)` | all 12 | **kept**, new: the belt over copyGuard, a watcher never submits |
| Pre-select effects (`if (readOnly) return`) | courtiers, rumors | **kept**: seeding is the preparer's; a watcher's draft is authoritative |
| `<fieldset disabled={readOnly}>` | all 12 | **removed**: copyGuard on the preparation step makes a copy inert, as in resolution |
| `disabled={readOnly \|\| …}` on the submit button | all 12 | **removed**: same; the button is greyed by `[data-watching]` and inert |
| `{readOnly}` on `CardPicker`, `DifficultyList`, `PlayerChips` | courtiers, duel, war, liaise, rumors | **changed to `theirs={readOnly}`**: the pick stays grey (someone else's pick); native `disabled` removed |
| `theirs={readOnly}` on `OptionCard`, `Chip`, `DuelTermsFields`, `Checkbox` | demand, introductions, duel, rumors | **kept**: a pick made by someone else is grey |
| `<Checkbox disabled={readOnly}>` | rumors | **removed** (`theirs` kept) |
| `draftPreparerID = readOnly ? focusPlayerID : currentPlayerID` | courtiers, demand, duel, liaise, rumors, war | **removed**: `currentPlayerID` is the preparer |
| `focusPlayerID` derivations | demand, duel, war | **removed** |
| `screenPlayerID = ctx.focusPlayerID ?? currentPlayerID` (#241) | courtiers | **removed**: `currentPlayerID` |
| `{#if readOnly}` "X's meeting peer" / "X has no peer…" snippets | liaise | **removed**: the preparer's own words ("Your meeting peer") |
| `{#if readOnly}` "Hidden under: <asset>" in place of the picker | rumors | **removed**: the copy draws the same picker (which asset holds it is public; the draft carries the id) |
| `{#if readOnly}` "Kept secret for now. Only X can read it." / "X is preparing the rumor." in place of the text box | rumors | **kept**: hidden information, decided from the real viewer (the draft never carries the rumor's text). Names `currentPlayerID` now, with a comment |
| `ownIntactAssets` filtered by `currentPlayerID` | rumors | **kept**, now correct by construction |

`PlanPanel` itself: `isFocusPlayer` / `readOnly` in the context, the `emitPrepDraft` guard, `displaySelectedPlanType`
(the draft relay), `readerOpen` / `toggleRow` (a watcher opens rows to read without shutting the preparer's
row) and the Refresh button's `disabled={!isFocusPlayer || busy}` (a belt) are **kept**; the finale notice and
`ReasonText`'s `isYou` are **changed** to `isScreenSubject`.

## How it was verified

Against my own server (`:8182`, private database) and in-process:

- `make check-fast`: passes (Go vet/lint/tests, svelte-check, Vitest, hook and tooling tests, tracker).
- New `plans/prepCopy.test.ts` (61 tests): for each of the twelve prep forms, a watcher's copy (bob, carol)
  renders the same markup as the preparer's own screen, apart from native `disabled`/`aria-disabled`/`tabindex`
  and the pick look (`selected` vs `theirs`); Spread Rumors differs only at its text box (hidden information).
  Also pins the three bugs, that a copy's cards aren't `disabled`, and, as source pins (svelte/server runs no
  effects), that every form guards submit and the draft relay on the real viewer and carries no
  `isFocusPlayer` / `focusPlayerID` / `viewerID`.
- Proved to bite: with `screenCopyOf` returning null for preparation (the old behaviour) 32 tests fail across
  `prepCopy`, `prepMirror`, `PlanPanelScreenPlayer` and `liaise/PrepForm` (the at-risk red, the main-character
  line and the finale notice each among them); with `theirs`→`readOnly` restored in Liaise, the
  "not drawn disabled" test fails. Both restored.
- New e2e `prep_copy.spec.ts`: a watcher's tab receives the preparer's draft, emits **no**
  `uneasy:prepare_plan_draft` event and submits nothing while its controls (row, textarea, submit, a card)
  are pressed and typed into. The preparer's tab does emit, so the count means something.
- e2e (151 tests, own server): `prep_copy plan_rows exchange_courtiers clandestinely_liaise host_festivity
  retinue_pieces propose_duel make_war make_demands chronicle_histories propose_decree make_introductions
  main_character_give_away`.
- 375px before/after (before = this branch's base build on `:8184`, same database, same game) of Exchange
  Courtiers, Propose Duel (both with the Explosive Finale notice) and Clandestinely Liaise, each as the
  preparer and as a watcher whose own peer is in the form. Attached to the PR.

**Did not run:** the rest of the e2e suite, and `make test-integration` (no Go changed). No client-code
change is stored or sent: the draft payloads and the WebSocket event are the same, so a tab on old code is
unaffected during a deploy.

## Behaviour changes to look at before merging

- Liaise's copy now says "Your meeting peer" and "You have no peer…" (the preparer's words), where it said
  "pia's meeting peer". This follows Round 16 ("you" included); `prepMirror.test.ts` asserted the old words.
- Spread Rumors' copy draws the "Hide the rumor under" picker with the preparer's pick instead of a
  "Hidden under:" line.
- The at-risk red now shows in a copy on the preparer's own cards (it was greyed by the card's `disabled`).
- The ineligible rows' reasons read "You can't…" in a copy, not "pia can't…". **Not in the item's list;**
  the same split as the finale notice, so I changed it. One line to revert (`isYou: screenIsSubject` in
  `PlanPanel.svelte`) if the owner wants third person there.
- A copy's textarea is focusable (it was `disabled`): on a phone, tapping it opens the keyboard, though typing
  is swallowed. Resolution copies already behave this way.

## Open questions for the owner

- Should a copy's text fields be `readonly` (no keyboard on tap) rather than only guarded? It would apply to
  resolution copies too, so it is not decided here.
- The non-plan screens (below): which should become copies, and when?

### The main event's non-plan screens (looked at, not changed)

- **Scene panel** (`SceneDetailsPanel`, a scene in progress): not a copy. It splits on `isFocusPlayer` (the
  End Scene button is drawn for the focus player only, and a claim button only for others) and on
  `currentPlayerID` ("Played by you", every card's at-risk red). A watcher sees their own "you" and their own
  red, not the focus player's.
- **Scene setup** (`SceneSetupForm`, out of scope): has its own mirror (`readOnly` + `draft`), natively
  `disabled`, with `viewerID={focusPlayerID}` as a patch for the at-risk red. `MainEventView` wraps it in
  the copy switch and `copyGuard`, but it is not drawn through `copyContext`.
- **Main-character choice** (`MainCharacterChoicePanel`): already a copy by construction: `MainEventView`
  passes `currentPlayerID={mcCopy ? heading.copyOf : currentPlayerID}`, so `amActing` and the peers are the
  copied player's. It does not use `copyContext` (the panel takes no context), but the effect is the same.
- **Shake-Up** (`ShakeUpView`): no copy at all. `isMyTurn`, `isMySpend` and `myTokens` read the viewer, so a
  watcher sees a different screen ("Each token of yours you spend…", "You have no tokens left to react
  with", the viewer's own reaction buttons) and there is no `data-watching` or `copyGuard` in the file.

## Noticed, not fixed

- `AssetCardSelectable`: `.card.disabled .count` is more specific than `.count.at-risk`, so any natively
  disabled card greys its at-risk red. Preparation no longer disables its cards; resolution pickers that pass
  `readOnly` still do.
- `PlanPanel`'s Refresh button keeps `disabled={!isFocusPlayer || busy}` beside copyGuard. Harmless, and
  `plan_rows.spec.ts` asserts it, but it is the same re-creation this item removes from the forms.
