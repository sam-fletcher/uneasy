---
title: "A scene waits on everyone in it, not only the player who set it"
order: 90
---

A playtester running a scene thought they were playing every character, because the
who-line named only them. Build [Who the scene waits
on](../../decisions/screen-anatomy/who-the-scene-waits-on.md): who is waited on, "Nothing to
add", "Sit this one out", the buttons to the chat and the new ending heading. The boards to
match are page `p2`, row B, of the canvas it names (`SW2-10` to `SW2-16`). Turn scenes only.

One PR: the server's list and the screens must land together, or players are told it is
their move on a screen with nothing to press.

**Server**
- `handler/row_state.go` returns `scene_active` in two places (the turn scene and the
  follow-scene), both with `focusActingIDs(game)`. Both need the new list, so write it once.
  `acting_player_ids` already drives the who-line, the clocks, Play's badge, the watcher's
  fade and the reminders.
- New stored state, so a migration: who has nothing to add and who is sitting out, per scene.
  Speaking in character, claiming a character, or an @-mention in the scene clears a player's.
  A mention also puts the last speaker back among those waited on, even if they had pressed
  nothing, until they next speak or press the button. An edit that adds a mention counts whenever it pings today. The last in-character
  speaker can be read from the scene's posts; a scene with none counts its owner as the last.
- A post, a claim, a press and an undo each change the list, so each must send the new row
  state. Today neither a chat post nor a claim does. ADR-010 sends a player's chat post
  behind the outbox and never lets it hold the outbox, to keep the feed in order. An in-character
  post can now also change the row state, so decide how that travels without breaking the feed's
  order, and amend the ADR in the same PR.
- Check every other reader that takes the acting players to be the focus player during a
  scene. Ending the scene stays the focus player's alone.
- **Reminders:** a player's wait must not restart when someone else speaks, but does when they
  speak and are waited on again, even if both fall between two of the reminder check's runs.
- Remove the scene's start ping (`sceneStartRecipients`, `sceneStartedCode`); keep its wording
  (`sceneBody` in `handler/push_wording.go`) for the first reminder of a wait that began with the scene, never the scene's owner's.

**Screens** (`SceneDetailsPanel.svelte`, `MainEventView.svelte`)
- Players in the scene, and players sitting out while a character is free, get their own live
  screen; every other watcher gets a copy of the scene owner's, whoever is named first.
- "Claim a character" opens the chat with its speaker list showing.
- `.step-actions` wraps these labels at 375px as it stands; the board keeps them on one line.
- `StepHeading.svelte` has "While you wait" built in; "When you're satisfied" is the same look
  with other words. Open PR #551 also edits that file,
  `MainEventView.svelte`, `stepHeading.ts`, `waitingOn.ts` and `handler/row_state.go`.

**Games mid-scene at the deploy:** an open scene has no stored answers, so it starts waiting on
everyone but its last speaker. Check that reads sensibly, and that a tab on old code still works.

**Check** with two players, with four, with the owner alone in the scene, with a free peer
everyone sits out, and with one player controlling two peers. Update
[the scenes style page](../../style/components/scenes.md), which describes the screens as built.
