# Speaking-as picker for non-focus controllers

## What changed and why

In a turn scene, a player who is not the focus player but controls their own
main character (the focus player added it to the scene, so
`scene_peers.controller_player_id` is theirs) got no "Speaking as" picker.
The server accepts their in-character posts (`validateSpeakingAs`), so only the
UI was wrong.

**Cause:** `ChatPanel.svelte`'s `personae` list skipped any controlled peer whose
id equalled `ownMainCharacter.id`, as a de-duplication for the focus player
(whose own MC is pushed explicitly just above). But the explicit push happens
only for the focus player. For a non-focus player their MC arrives *only* via
the scene's peer list, so the skip dropped it, leaving just "yourself" and
`personae.length > 1` was false. The props, types and load order were all fine.

**Fix:** de-duplicate against what is actually already in the list, not against
the player's MC.

## How it was verified

- New `ChatPanel.persona.test.ts` (svelte/server render): focus player, non-focus
  controller of own MC, non-focus controller of someone else's peer, a player with
  no peer, no scene. The non-focus-own-MC case failed before the fix.
- New e2e in `chat.spec.ts` (bob, non-focus, 375px): picker shows two options,
  choosing his character posts with `speaking_as_asset_id` set. Run against a
  private server (:8173) built from this branch.
- Reproduced on main (:8080), then 375px before/after screenshots via `shot.mjs`.
- `make check-fast` passes.
- Did **not** run: `make test-integration` (no Go changes).

## Behaviour changes to look at before merging

- A non-focus controller now has the picker. It defaults to "yourself", like
  before, so nothing is posted in character unless they choose it.

## Open questions for the owner

None.

## Noticed, not fixed

None.
