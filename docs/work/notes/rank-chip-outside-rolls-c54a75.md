# Rank chip outside a roll, and the word "status" out of the UI

Built the second half of round 20 (2026-12-02): the rank chip (`shared/RankChip.svelte`, PR #234)
now shows a player's rank everywhere outside a roll too, and "status" leaves the UI. Item file
deleted; `help-panel-polish.md` notes that its "status" part is done here.

## What changed and why

- **Retinue rank strip** (`RetinueView.svelte`, `shared/rankStrip.css`): three `RankChip`s in the
  sheet's player's colour, in place of the Rank/Status pairs. `statusFromRank` and the status
  numbers are gone. The chip is the sheet's player's, so a viewer's sheet reads the same as the
  owner's. A track with no rank draws no chip (it used to draw dashes).
- **Duel stake line** (`plans/duel/SetupPhase.svelte`): "Your ◆ EST 2 lets you stake up to 5
  assets.", chip inline, above the picker. The picker's label loses "(all you own; esteem allows
  M)" and keeps "(all you own)". The cap (1 + 6 − rank, `game.MaxStakes`) and the server check are
  unchanged. `SetupPhase` now takes the esteem rank (`myEsteemRank`) and works the cap out itself;
  `ProposeDuelPanel` no longer has `statusOf`, which fell back to 0 and showed a cap of 1.
  While the rank is unknown the stake line and the picker are not drawn at all.
- **Shake-Up** (`phases/ShakeUpView.svelte`): "lowest status first" → "lowest-ranked first" in the
  copy and the code comments. Checked against `game.ShakeUpTurnOrder`: it walks rank 5 down to
  rank 1, so the lowest-ranked player (rank 5) acts first. The wording matches the order.
- **Help → Rankings** (`HelpContent.svelte`): the example strip is three real `RankChip`s in
  seat 1's colour ("You"). The caption says rank only: "every track shows a rank as a chip … Rank
  1 is the top." Layout untouched; `help-panel-polish` still owns the tab's redesign.
- **Search for user-facing "status"**: see the PR body for the full list of remaining hits and why
  each stays.

## How it was verified

Against this worktree's own code (server on :8172, private DB `uneasy_claude_rank_chip_outside_rolls_c54a75`,
dropped at the end):

- `make check-fast` — passes (Go lint/vet/deadcode/unit, svelte-check, Vitest, hooks, tracker).
- `make test-integration` on the private DB — passes.
- Vitest: `ProposeDuelPanel.test.ts` (stake line: duellist, watcher copy, no line before the rank
  loads), `retinuePieces.test.ts` (rank strip: three chips, the sheet's colour on another player's
  sheet, none without ranks), `lobbyShakeupEnd.test.ts` (no "status" on the Shake-Up screens),
  `planPanelsC.test.ts` (prop rename).
- Bite checks: with the chip's player swapped to the viewer, the Retinue colour test fails; with
  the duellist's rank defaulting to 6, the "no line until loaded" test fails. Both restored.
  The Shake-Up absence test was not shown to bite (the sentence is only drawn once the tokens load,
  so the unit test does not render it); the sentence is pinned by an e2e assertion instead.
- e2e on the worktree's server, against `retinue_pieces`, `sheet_swipe`, `rankings_sheet`,
  `propose_duel`, `shake_up`, `back_dismiss`, `styleguide`: all pass. `retinue_pieces` needed
  its shape count changed (the strip's chips carry the shape); see the PR body.
- Evidence at 375px, before (main on :8090) and after (this branch), shot with a temporary
  Playwright spec that has since been deleted.

## Behaviour changes to look at before merging

- The Retinue strip shows chips, not Rank/Status pairs; no "Status" anywhere on the sheet.
- The stake line appears above the picker. A duellist whose esteem rank has not loaded sees no
  stake line and no picker until it has (normally a moment, since ranks come with the game).
- A watcher's copy of the duellist's screen shows the duellist's line and chip, the same words.
- Help's Rankings example uses the real chip, in the seat-1 colour.

## Open questions for the owner

- The dev styleguide page (`frontend/src/routes/dev/styleguide/+page.svelte`, `/dev/styleguide`)
  still titles a section "Status words" and says "its status is a word". The words are the
  status-word recipe's name (`.status-word`, also in `docs/STYLE_GUIDE.md`). Rename the heading
  and copy to a non-"status" term, or leave the recipe name as design vocabulary? I left it.
- Shake-Up wording: "lowest-ranked first" is the choice made here. Confirm it reads right.

## Noticed, not fixed

- Server code comments still say "status" for the esteem stake cap and turn order:
  `game/shake_up.go` (ShakeUpTurnOrder's comment and NextShakeUpActor's), `game/duel.go` (MaxStakes),
  `handler/shake_up_rolls.go:23`, `handler/plan_propose_duel.go` (lines near 149 and 171). Not UI,
  outside this frontend item.
- Frontend code comments that still name "status" for the rank or the cap, not drawn: e.g.
  `plans/SpreadRumorsPanel.svelte:114`, `plans/shared/DifficultyPiece.svelte` header (it says "no
  status" as a rule), `plans/duel/SetupPhase.svelte` comments (the cap formula).
