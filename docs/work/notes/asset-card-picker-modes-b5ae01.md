# asset-card-picker-modes-b5ae01 — hand-over note

Branch `claude/asset-card-picker-modes-b5ae01`. Built from `docs/work/next/asset-card-picker-modes.md` (ruled
2026-12-02), which is deleted. Frontend only.

## What changed and why

**1. The at-risk red is the screen player's own (every picker).** The red count and caret came from
`AssetCardSelectable`'s `atRiskMark`, which defaulted on, so every picker drew it on any card. You can't add a
note to someone else's card, so the red there was a warning you can't act on. The component now takes a
`viewerID` prop and draws the red only when the card's owner is that player (`atRiskMark` stays as an opt-out).
No viewer, no red: a caller that forgets the prop loses the red rather than showing it on someone else's card.

Callers, decided once (the prop, not a context, on the card itself):

| Caller | Viewer passed |
|---|---|
| `DiceRollPanel` (2 cards: leverage) | `currentPlayerID` |
| `RetinueView` (was `atRiskMark={canEdit}`) | `viewerPlayerId` |
| `SceneDetailsPanel` (3) | `currentPlayerID` |
| `SceneSetupForm` (3: Where, Always present, Who else) | `focusPlayerID` (the screen's player, live or copied) |
| `ShakeUpView` (2 cards, 1 `CardPicker`) | `currentPlayerID` |
| `MainCharacterChoicePanel` (`CardPicker`) | `currentPlayerID` |
| `CardPicker` (about 50 plan-form callers) | the plan root's screen player, see below |
| `/dev/styleguide` (11 cells) | explicit ids per cell |

The plan forms can't each take a prop without ~50 edits, so the plan roots publish the screen player as a
context: `PlanPanel` and `LazyPlanPanel` call `provideScreenPlayer(() => ctx.currentPlayerID)`
(`frontend/src/lib/screenPlayerContext.ts`). `CardPicker` reads it, and an explicit `viewerID` prop overrides
it. In a watcher's copy `ctx.currentPlayerID` is the copied player, so the copy shows that player's own
cards red, as their live screen does. `PlanPanel` covers the refresh row (its picker sits in the panel, not
under `LazyPlanPanel`). `LazyPlanPanel` covers takeovers and the war drawer.

**2. A card already committed in leverage mode drops the orange die.** `AssetCardSelectable` draws the die in
the right-hand cluster for any leveraged card. In the dice roll the locked chip in the left slot already says
"leveraged", so the die is now hidden there (`leverageMode`). Uncommitted cards keep the die on the chip.
Outside leverage mode (pickers, the retinue) a leveraged card still shows the die.

**3. The scene setup's Where picker draws the secret eyes.** `SceneSetupForm` now reads
`useSecretCounts()` and passes `knownSecretCount` for holdings, as `CardPicker` and `SceneDetailsPanel` do.
The same form's "Always present" and "Who else" cards draw the eye too (review follow-up: DECISIONS says the eye is part of one card everywhere).

**Docs.** `docs/STYLE_GUIDE.md` now says the red marks only the viewer's own asset cards, in the retinue and
in every picker; the "pending the owner's answer" wording is gone. `/dev/styleguide` cells show a yours-red
card and a someone-else's card with no red.

## How it was verified

Against this worktree's own code and a private database, `uneasy_claude_asset_card_picker_modes_b5ae01`
(the integration run used `..._it`, dropped afterwards). Servers were not run on `:8090` or `:8080`.

- `make check-fast`: passed. svelte-check 0 errors; Vitest 3111 passed (includes the style-guide colour test);
  Go vet and unit tests; hooks; tracker check.
- `make test-integration` on a private database: every package `ok` (handler 528s).
- **Proved the new tests bite:** with `AssetCardSelectable.svelte`, `SceneSetupForm.svelte` and
  `plans/CardPicker.svelte` reverted to `HEAD`, 8 of the 13 tests in
  `frontend/src/lib/components/assetCardPickerModes.test.ts` fail (ownership, the picker with a viewer,
  the plan-root context, the Where red, the Where eyes, the committed chip without a die). The other five
  pass on both: they pin behaviour that was already right (healthy card, no viewer when `atRiskMark` is off,
  the outside-mode die). `retinuePieces.test.ts` "goes red for the owner only..." was rewritten for the new
  rule: it asserted red with no viewer, which is the old behaviour.
- **e2e, against this worktree's server on :8187 (a worktree build, private DB):**
  `scenes`, `retinue_pieces`, `shake_up`, `make_demands`, `plan_rows`, `propose_duel`: 54 of 55 passed in the first
  run. The one failure, `make_demands.spec.ts:101` (a 30s timeout in its first test, "Target page … closed"),
  passed on a clean rerun of the whole spec (20 of 20). It did not touch the at-risk or leverage paths, and I
  have not found its cause; treat it as a flake under load until it recurs.
  `make_war`, `seek_answers`, `clandestinely_liaise`, `spread_rumors`, `propose_decree`, `spread_propaganda`,
  `make_introductions`, `play_steps`: 80 of 80 passed.
- **375px screenshots** (taken by a throwaway spec, deleted, not committed):
  - Scene setup, Alice's own live screen: her holding (at risk, with a secret) is red with the open eye; Bob's
    holding is at risk too and is not red.
  - The Where picker with the secret-bearing card.
  - Dice roll, Bob's own screen: one committed card (filled chip, no die) and one uncommitted card (outlined
    chip with the die).
  - Watcher's copy of the scene setup as Bob: the copy shows Alice's own cards red, Bob's not.
- **Not verified:** the `/dev/styleguide` cells were not screenshotted (svelte-check and the unit suite pass).
  The war drawer's `BattleCostForm` and the takeover pickers take the screen player from the context; the
  e2e specs for them passed, but no shot was taken of an at-risk card there.

## Behaviour changes to look at before merging

- Other players' cards in every picker (plan forms, the dice roll, scene setup, shake-up, main character) are no
  longer red. The red now appears only on the viewer's own at-risk cards.
- The dice roll drops the die beside a committed chip. Nothing else about the chip changed.
- The Where picker now draws secret eyes. The eye's count comes from the same per-viewer secret counts the
  other pickers use; nothing new is sent to the client.
- `SceneSetupForm`'s "Always present" and "Who else" cards now get the red on the focus player's own cards,
  so the focus player's main character can show a red warning in the scene setup.

## Open questions for the owner

None outstanding from this PR.

## Review follow-up (screen player per phase)

The screen player is now decided by `screenPlayerOf` (lib/screenPlayerContext.ts), not by `ctx.currentPlayerID`:
while a plan resolves it is `ctx.currentPlayerID` (the copied player in a watcher's copy); in preparation and
the Refresh row, where a watcher sees a read-only mirror of the focus player's form, it is `ctx.focusPlayerID`.
`PlanPanel` and `LazyPlanPanel` both publish it. `LazyPlanPanel` stays a provider because takeovers and the
war drawer mount plan panels outside `PlanPanel`; in prep mode it answers the focus player too, so a nearer
provider can't override `PlanPanel`'s answer.

Tests: `PlanPanelScreenPlayer.test.ts` renders `PlanPanel` (a watcher's copy of a resolving plan) through
a probe that draws a real `CardPicker`; removing the provider from `PlanPanel` fails it. It can't render the
preparation block or the Refresh row on the server, because those wait for client-loaded eligibility. The
preparation case is checked in the browser instead: bob's copy of alice's Clandestinely Liaise preparation,
with alice's Confidant red and bob's not (DOM read, and the screenshot in the PR).

## Noticed, not fixed

- `RetinueView` still passes `canEdit` to other props (note editing, the swap); only the red moved to
  `viewerID`.
- The `make_demands` first-test timeout (see Verification): one failure in a run of about 135 e2e tests, not
  reproduced on rerun.
