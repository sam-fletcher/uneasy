---
title: "A Shake-Up option picked but not sent keeps Announce enabled after the act moves on"
order: 343
---

`ShakeUpView.svelte` keeps the spender's draft (`pickedOption`, `pickedAssetID`, `pickedMarginaliaID`,
`pickedTitleID`) in local state that a snapshot never touches, which is what lets a half-made pick survive
a refresh. But the draft is not cleared when the act moves on: a spender who picks an option and leaves it
unsent, while play moves to the next act on another device (the options on offer change), keeps the old
pick in `pickedOption`, so `announceReady` stays true and Announce is enabled with no chip lit (the chip
for it is no longer in the list). The server refuses the announce, so nothing is corrupted, but the player
sees a live button with nothing chosen. The same on `main`; found by the review of the PR that made the
screen read again after a reconnect, which made it easier to reach (a woken phone comes back to a later act).

Done when the draft is dropped, or the button disabled, as soon as the snapshot's options (or
`game.shake_up_category`) no longer contain the picked key, with a spec that moves the act on from another
page while a pick is unsent (`frontend/tests/e2e/helpers/sockets.ts` cuts and restores a page's socket for
real). Leave the title picker alone if the session changing it (the title-claim work in `ShakeUpView`) has
not merged: it owns `pickedTitleID`.
