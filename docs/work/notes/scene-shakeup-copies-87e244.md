# Scene setup and the Shake-Up: a watcher's copy is drawn as the actor

Branch `claude/scene-shakeup-copies-87e244`. Item: `next/scene-setup-and-shake-up-copies.md` (deleted).

## What changed and why

Round 16: every player sees one screen. Their own while the game waits on them, otherwise a grey, inert 1:1
copy of the first waiting player's screen, in that player's words. Plan resolution, preparation (#254) and the
Refresh row already did this through `copyContext`. Scene setup and the Shake-Up still built a watcher's view
by hand (`viewerID={focusPlayerID}` patches, native `disabled`, "Players take turns…" lines). Now they draw
the actor's screen and let `copyGuard` and the grey do the rest.

- **Scene setup.** `SceneSetupForm` takes `currentPlayerID` (the player the form is drawn AS) in place of
  `focusPlayerID`. `MainEventView` passes `sceneScreenPlayer`: the first waiting player's id from the heading
  on a copy (the focus player), the viewer otherwise. The native `disabled` on every control is gone;
  `canSubmit` reads the displayed picks so a copy's button looks like the actor's.
- **The Shake-Up.** `ShakeUpView` computes `screenPlayerID` (the viewer on their own screen, the first waiting
  player on a copy) and draws the open step AS that player: their tokens, their words, "Your own" labels,
  at-risk red. The step sits in `<div data-watching={copy} use:copyGuard={copy}>`. The rolling step is a copy
  too (`DiceRollPanel` gained `copy`).
- **A viewer's own out-of-turn reaction.** The server accepts `ShakeUpAdjust` / `ShakeUpPass` from any
  non-spender with a token while a spend is open, including a player who has already reacted and a spend that
  is ready to commit (ADR-008 §4 ruling 5). Round 16 calls that "an optional move of your own", so it is drawn
  under the copy, under its own "Your move" sub-heading, in a `data-watching='off'` wrapper (`viewerReacts`),
  with the viewer's own tokens. Nothing in the rules or rulings left its placement open, so no question file.
- **Page heading.** The Shake-Up's phase heading goes grey for a watcher, as it does in the other phases.
- `snapshot` on `ShakeUpView` is a test-only prop: the table never passes it. It lets `svelte/server`
  render the view with a server snapshot, because the view fetches its state in the browser.

### Every use in the four files

| Use | File | |
|---|---|---|
| `readOnly` (prop) | SceneSetupForm | **kept**: decided from the real viewer; read the draft, emit nothing, submit nothing |
| `readOnly` in draft read (`displayHoldingID` etc.) | SceneSetupForm | **kept**: only the focus player has local state |
| `readOnly` guard on the draft-emission effect | SceneSetupForm | **kept** |
| `readOnly` guard in `submit()` | SceneSetupForm | **kept**, new: belt over `copyGuard` |
| `theirs={readOnly}` on cards, peers, chips; `.theirs` classes | SceneSetupForm | **kept**: someone else's pick is grey |
| `disabled={readOnly}` on holdings, peers, time chips, two text inputs | SceneSetupForm | **removed**: `copyGuard` makes the copy inert |
| `input[type='text']:disabled` CSS | SceneSetupForm | **removed** with the `disabled` it styled |
| `focusPlayerID` (prop, `focusMainCharacter`, `presentablePeers`, cards' `viewerID`) | SceneSetupForm | **changed to `currentPlayerID`**, the player drawn AS |
| `canSubmit` / `hasLocation` / `hasTime` | SceneSetupForm | **changed**: read the displayed picks, button no longer `disabled={readOnly \|\| …}` |
| `readOnly={!isFocusPlayer}` | MainEventView | **kept** |
| `viewerID={focusPlayerID}` patch on the form | MainEventView | **removed**; `currentPlayerID={sceneScreenPlayer}` |
| `isFocusPlayer` (heading, picker, plan takeovers) | MainEventView | **kept**: main-character choice and plan cards are out of scope |
| `readOnly: false` in the plan context | MainEventView | **kept**: not this item |
| `myTokens` | ShakeUpView | **renamed `screenTokens`**: the screen player's count; a viewer's own appear only in their own move |
| `isMyTurn` | ShakeUpView | **renamed `isScreenTurn`** |
| `isMySpend` | ShakeUpView | **renamed `isScreenSpend`** |
| `myPassed` | ShakeUpView | **renamed `screenPassed`** (via `passedBy(id)`); the viewer's own pass state drives their own move |
| `targetableAssets`, `titleablePeers`, `ownerLabel`, cards' and `CardPicker`'s `viewerID` | ShakeUpView | **changed**: follow `screenPlayerID` |
| `announce()`, `commit()` | ShakeUpView | **kept**, new `if (copy …) return` belt |
| React buttons | ShakeUpView | **changed**: a snippet drawn twice, once as the screen (`inert` on a copy) and once live under the copy |
| "Players take turns in reverse rank…" / "You have no tokens" fallbacks | ShakeUpView | **removed**: a watcher now sees the actor's form; the one real dead end reads "Nobody has a token left" |
| `currentPlayerID` / `viewerID` / `copy` | DiceRollPanel | **changed**: `currentPlayerID` = the roller on a copy; `copy` makes `run()` a no-op |
| "is rolling for …" line | DiceRollPanel | **kept** for a viewer the game isn't waiting on and with no roller to copy |
| `shakeUpWaitingOn`, `stepHeading` | lib | **unchanged**: they already named the first waiting player |

No payload or server changes. A tab on old code is unaffected: it still builds its own view from the same
state and broadcasts, and a watcher on new code sends no draft and submits nothing.

## How it was verified

- `make check-fast`: passes (lint, Go unit, svelte-check, Vitest, tracker check).
- Unit tests that render the actor's markup: `phases/sceneSetupCopy.test.ts` (7) renders `MainEventView` as
  the focus player and as a watcher; `phases/shakeUpCopy.test.ts` (19) renders `ShakeUpView` per seat for the
  announce, reaction (pending, already reacted, several pending), commit (payable, unaffordable showing the
  spender's pool) and roll steps, plus the at-risk red following the screen player. `SceneSetupForm.test.ts`,
  `theirsPick.test.ts`, `assetCardPickerModes.test.ts` and `lobbyShakeupEnd.test.ts` were updated for the renames
  and the new fallback line. (`PlanPanelScreenPlayer.test.ts` pins `viewerID={` counts and needed no change.)
- **Proved to bite:** scene setup: re-adding native `disabled` fails 1 test; passing the viewer as
  `currentPlayerID` fails 3. Shake-Up: `screenPlayerID = currentPlayerID` fails 14.
- e2e against my own server (`:8187`, private database `uneasy_claude_scene_shakeup_copies_87e244`):
  `scene_setup_copy` (a watcher emits no `uneasy:scene_setup_draft` and begins no scene; the focus player emits),
  `shake_up_copy` (3 tests: announce copy with no writes; reaction window as the spender's copy in the
  reactor's words, plus an already-reacted viewer's own working move recorded as them; the roll copy rolls
  nothing), and the existing `scenes`, `shake_up`, `prep_copy`, `play_steps`, `ending_vote`, `public_record`,
  `rankings_sheet`, `retinue_pieces`, `main_event_seed`, `main_character_give_away` specs. Two existing
  assertions changed with the behaviour (below).
- 375px before/after shots (before = a build of `origin/main` on the same database, same games): scene setup
  and each Shake-Up step (announce, reaction window, a reacted viewer with their own move below, commit, roll),
  as the actor and as a watcher. All opened and read.
- Round-2 fixes (coordinator review): the roll copy's gold section labels now grey with the copy
  (`.section-label` takes `--color-text-gold`; an e2e compares a copy's label colour with the roller's, and fails
  with the old `--color-accent`); a copy's Lower says `aria-disabled="true"` (unit test, fails without the fix);
  "Nobody has a token left" shows only once a snapshot is in and every pool is empty, else "Waiting for the next
  move…" (two unit tests). Re-shot the roll screens; the actor's five screens match their before shots.
- **Did not run:** `make test-integration` (no Go change). The e2e specs not named above. The e2e specs' own
  bite was not separately proved (their assertions are the same as the unit tests' that were).

## Behaviour changes to look at before merging

- A Shake-Up watcher no longer reads "Players take turns in reverse rank…" or "You have no tokens". They see
  the turn player's announce form, greyed. There is no Shake-Up draft relay, so the copy of the announce form
  shows no picks until the spend is announced.
- During a spend, a watcher sees the spender's or reactor's own words ("raise it to make carol pay more…")
  and token pool. Their own reaction is the "Your move" block under it.
- Token counts and "Your own" labels in a copy are the screen player's; a viewer's own tokens show only in
  their own move.
- The Shake-Up page heading is grey for a watcher.
- The roll copy no longer says "carol is rolling for Esteem…": it is the roller's leverage screen, greyed. The
  line stays only for a viewer the game isn't waiting on who has no roller to copy.
- Scene setup's cards, peers and time chips are no longer natively `disabled`, so their borders match the
  actor's (greyed by the copy) instead of the disabled look.
- At-risk red in a copy follows the screen player (the 2026-12-02 ruling), as in preparation.

## Open questions for the owner

- `questions/shake-up-react-after-gate-closes.md`: a viewer can still raise or lower a spend after the reaction
  gate has closed, while the spender chooses Pay or Abandon. The server already allowed it and main drew live
  buttons there; the copy now draws it as "Your move" under the spender's Pay copy. No behaviour changed.

## Noticed, not fixed

- `copyGuard` skips an element that already has an `aria-disabled` attribute (a card checkbox's
  `aria-disabled="false"` is one), so a blocked card checkbox in any copy keeps `aria-disabled="false"` for
  assistive tech. The click is blocked. `copyGuard.ts` was off limits here.
