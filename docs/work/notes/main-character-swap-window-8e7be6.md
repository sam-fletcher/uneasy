# Changing main character: only in scenes and plan preparation

## What changed and why
The retinue's outline star swapped a main character at any moment, a plan's
resolution included. The swap breaks the former main character, and a break that
tears its last note destroys it, which could land on something a resolving plan
holds (a duel stake, Liaise's meeting peer). The owner ruled the window on
2026-11-30 (round 13).

- **Server (`handler/assets_main_character.go`).** `applyMainCharacterChange`
  now reads the row state and refuses a swap with a 409 unless it is one of
  `SceneSetting`, `SceneActive` or `PostSceneAction`. The open states are a list
  (`mainCharacterSwapOpenStates`), never the closed ones, so a state added later
  starts shut. It is a slice and not a map or switch because the `exhaustive`
  linter demands every state in a map literal, which is the blocklist this
  avoids. The gate runs only when there is an old main character to break: a
  player with none (`AwaitMainCharacterChoice`) still picks through the same
  route, and the integration test pins that with a plan resolving.
- **Demote refused.** `is_main_character: false` is now a 400. The UI never sent
  one; through the API it left a player with none, and the replacement gate then
  let them pick any peer with no tear.
- **One list.** The row state carries the answer as `main_character_swap_open`
  (set in `computeRowStateForGame` from the Go list, additive and omitted when
  false), so the client keeps no list of its own. An older server that doesn't
  send it reads as closed. Chosen over a TS copy plus a drift test, because the
  field was small: the one place that builds the row state already attaches the
  title plan the same way.
- **Retinue (`RetinueView.svelte`, `lib/mainCharacterSwap.ts`).** The table page
  passes `rowState`, and the star reads `main_character_swap_open`. Outside the window the
  star is still tappable and the peer's tile shows one line ("You can change main
  character during scenes and plan preparation."), whatever is under way. The
  picker now reads "Make *X* your main character / Your former main character is
  broken: tap the note to tear", and when the note is the last one, a red notice
  with the tear mark: "This is the last note on *Y*: tearing it destroys them."
  The line and the warning follow the signed-off boards R13-20 and R13-21.

## How it was verified
- `make check-fast`: passes.
- `make test-integration` on a private database: `TestMainCharacterSwap_*` in
  `handler/assets_main_character_integration_test.go` (open in a scene; last note
  destroys; refused with a plan resolving and with one queued; demote refused;
  forced replacement works with a plan resolving). With the gate and the demote
  refusal disabled, the refused-outside-the-window cases and the demote case fail
  (the others pass, as they should). Unit tests: `mainCharacterSwap.test.ts`, and
  `assets_main_character_test.go` pinning the list to exactly the three states.
- Each integration test asserts its starting row state first (`requireRowState`),
  so none can pass for the wrong reason.
- By hand at 375px against my own server, as the retinue's owner: a swap in a scene
  (picker, red last-note warning, swap done); a two-note main character (no
  warning); a swap attempt while Make Demands resolves (the one line, no request
  sent); the forced replacement in a scene-state game (panel, pick, play resumes).
  Before shots come from `main` built in a throwaway worktree.
- Not run: the e2e suite (no spec swaps a main character through the star); a
  bystander's view (the star is owner-only, so nothing changes for them); the
  Prologue and Shake-Up retinue, where the star is shut by the same allowlist
  but I did not look at it.

## Behaviour changes to look at before merging
- A swap during a plan's resolution, an open roll, the cost of battle, a queued
  plan or the Shake-Up now shows the line instead of the picker. The rows a
  prepared plan waits are `SceneSetting`, so they stay open, as ruled.
- In the Prologue the star is shut too (ruled: not in the Prologue or the
  Shake-Up). The server's row state there is `phase_not_main_event`, so a swap
  that replaces a main character is refused. Nobody should be relying on it,
  but it is a change for a table mid-Prologue at deploy.
- API: demote is a 400 with its own message; a closed swap is a 409.

## Open questions for the owner
None.

## Noticed, not fixed
- Known gap: the gate reads the row state and then writes, with no transaction, so
  a request racing a plan kickoff could land just after the window shut. Accepted:
  the window is about what a break can reach, and a plan re-checks its saved assets
  when it resolves.
- A direct swap (the old main character has no notes left to tear) now shows the
  server's refusal on the tapped peer's tile; before, it failed silently.
- `UpdateAsset` writes a rename before it tries the main-character change, so one
  request with both fields could rename and then be refused. The app never sends
  both; left alone to stay out of `UpdateAsset`'s top, where `unused-asset-routes`
  is editing nearby.
- `settleDuelClaimsAfterDestroy` is still called from the swap; the
  `duel-destroy-cleanup` item removes it once the war build lands too.
