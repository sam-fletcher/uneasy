# Main-character routes wait for the gate — hand-over note

Branch `claude/mc-routes-gate-d1359f`. Built from `docs/work/next/main-character-routes-wait-for-the-gate.md`
(deleted), with the owner's ruling of 2026-12-01 on a player who loses their last peer.

## What changed and why

A player with no main character replaces it only once the gate
(`RowStateAwaitMainCharacterChoice`) opens. The gate already ran at the right time. The server let two routes run
early, which was a hidden power: a player could time a new main character against a plan's resolution, to dodge
or absorb a festivity's "break yourself".

- **Conscript** (`ReplaceMainCharacterWithNewPeer`, `handler/assets.go`) now calls
  `ensureMainCharacterChoiceGate` after its existing guard (`ensureOwesConscription`), so its messages are unchanged.
- **Free promote** (`applyMainCharacterChange`, `handler/assets_main_character.go`) calls the same helper in the
  `oldMC == nil` branch only. A swap of a main character who is still there keeps the swap window
  (`mainCharacterSwapOpenStates`) exactly as it was.
- **Re-asserting your own main character stays a no-op.** A promote of the asset a player already holds as main
  character returns the old 200 and changes nothing. The gate check skips it (`!asset.IsMainCharacter`), so it's
  not refused as if a new choice were being made.
- **The helper** reads `ComputeRowState(ctx, q, gameID)`, the same call as the swap window and the other handlers.
  It's per game, so it checks the caller is one of `ActingPlayerIDs`. A caller with no main character always is,
  so that check is belt and braces. Refusals return 409 with one of three lines, chosen by what blocks:
  - the Shake-Up: "No new main character is chosen during the Shake-Up.";
  - the cost-of-battle step, meaning a row's battle cost owed (`RowStateAwaitBattleCost`) or a surrender claim open
    (`RowStateAwaitSurrenderClaim`): "You'll choose a new main character once this row's cost of battle is paid."
    A surrender is a form of paying the cost (RULINGS, Make War), so one line covers both;
  - otherwise (a plan): "You'll choose a new main character once this plan is over."
- **Who can call them** is unchanged. The caller is always their own seat (`parseGamePlayer`), and a promote on
  someone else's peer still gets the 403 from `requireAssetOwner` before the new check runs.
- **Test change:** `TestMainCharacterSwap_ForcedReplacementStillWorks` asserted that a peerless player promotes
  mid-plan. That was the hidden power, so the test is replaced by `TestMainCharacterChoice_OpenAtTheGate`.
- `row_state.go` is untouched.

## How it was verified

- **Red on the code before this change, first.**
  - The first commit's refusal cases failed on `main` with 200/201 instead of 409
    (`TestMainCharacterChoice_RefusedMidResolution`, `TestMainCharacterChoice_RefusedInTheShakeUp`, each promote and
    conscript). They pass after the change.
  - The re-assertion no-op failed with 409 "once this plan is over" (plan resolving) and with 409 in the Shake-Up,
    where it should be 200. It passes after the guard.
  - A surrender claim open failed with the plan line, where it should be the battle line. It passes after the
    switch case.
- **Pinned:** `TestMainCharacterChoice_RefusedDuringTheCostStep` covers a battle cost owed and a surrender claim
  open, each for promote and conscript. With the battle-or-surrender case of the switch removed, all four subtests
  fail, so deleting that case breaks a test. Battle-cost setup is written with the same helpers as
  `TestComputeRowState_BattleCostGate_PreemptsPlans`, in the handler's own package.
- **Guards that must not move, passing before and after:** at the gate both routes succeed; another player's promote
  gets 403 "you do not own this asset"; a second conscript at the gate gets 409 "you already have a main character".
- `make check-fast` on this worktree: passed (EXIT 0).
- `make test-integration` on this branch's private database, `uneasy_claude_mc_routes_gate_d1359f`: passed
  (EXIT 0; `handler` 355s), run after the last code change.
- **Live, on this worktree's server** (private database `uneasy_claude_mc_routes_gate_d1359f_play`, game 1,
  Exchange Courtiers, Ben's only peer taken by the dev route):
  - Ben mid-plan at 375px: no conscript panel, the table waits on Ada's roll. `mcgate-mid-Ben.png`.
  - Ben's conscript mid-plan: 409 with the mid-plan line.
  - Ben at the gate: the conscript panel, "You have no peers left to promote…". `mcgate-gate-Ben.png`.
  - Ada at the gate: the promote panel for her peer. `mcgate-gate-Ada.png`.
  - Cy, a bystander at the gate: a greyed copy drawn as the first acting player, which is the component's
    documented design. `mcgate-gate-Cy.png`.
  - Ben's conscript at the gate after the plan ended: 201.
- **The outline star, tapped mid-plan** (game 63, Exchange Courtiers, plan resolving). Ada took Ben's main character
  by the dev route, so Ben has no main character. A star only sits on a peer, so Ben also held one spare peer,
  "Spare friend". Ben opened his retinue and tapped that peer's star. The server's line appears under the peer's
  name in red: "You'll choose a new main character once this plan is over." `mcgate-star-mid-Ben.png`. A player
  with no peer at all has no star to tap, so this screenshot is the case that can show the line.
- **Concurrency:** two taps on Conscript at the gate, sent together: one peer was created (the migration 057
  partial index holds). See "Noticed, not fixed" for the loser's response.
- **E2E** against this worktree's server (`E2E_BASE_URL=http://localhost:8194`): `retinue_pieces`,
  `exchange_courtiers`, `host_festivity`, `propose_duel` and `clandestinely_liaise` specs, 50 of 50 passed. This was
  before the no-op guard and the switch case. Re-run after them against this worktree's server
  (`E2E_BASE_URL=http://localhost:8196`): `retinue_pieces` and `exchange_courtiers` specs, 17 of 17 passed.

**Not run against this code:** the Shake-Up was not checked in the browser, only by the integration test; the
promote route for a peerless player was not driven live (no peer to promote), so it rests on
`TestMainCharacterChoice_RefusedMidResolution` and `…_OpenAtTheGate`.

## Behaviour changes to look at before merging

- A game parked mid-plan with a peerless player: that player's conscript and promote now get 409 until the gate
  opens. Nothing else changes, and no client change was needed for this.
- **The outline star stays, and tapping it states the rule.** `RetinueView.svelte` shows the outline star
  ("Make main character") on every peer that isn't the main character, whatever the row state. The star stays
  visible to a player with no main character, and the press shows the server's line under the peer. That follows
  the existing ruling that a closed window is one line, stated when the star is tapped (DECISIONS, "Out-of-turn
  actions"), and the principle that an option that can't be chosen is shown with its reason (RULINGS, Host
  Festivity: "no main character to break" is shown greyed with its reason, principle 3's agency limit). No client
  change was made.
- The gate panel for non-acting players draws the first acting player's panel as a greyed copy, which
  includes that player's "Make main character" control, greyed. That is the component's documented design
  (`MainCharacterChoicePanel.svelte` header), so nothing changed.

## Open questions for the owner

None from this change. The two questions filed in the first commit were withdrawn after review: the surrender
claim takes the battle line (a surrender is part of paying the cost), and the star is kept with its line (see
above).

## Noticed, not fixed

- **A true double tap on Conscript at the gate** (two requests in flight): one peer is created, but the second
  request gets **500** "could not create main character", not 409. The guard in `ensureOwesConscription` reads the
  asset list before either insert, so both pass; the migration 057 index then rejects the second insert. This was
  already the behaviour before this change (the brief said to check it holds, not redesign it). Mapping that insert
  error to 409 would be a small follow-up in `createConscriptedMainCharacter`.
- The lines are not checked for the Prologue or an ended game: a peerless player there gets the plan line.
  Neither state can hold a peerless player in play, so this is unreachable today.
