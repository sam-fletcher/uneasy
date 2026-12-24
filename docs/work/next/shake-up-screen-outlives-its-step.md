---
title: "Shake-Up: a pick or a pay screen stays live after its step is over"
order: 343
---

Three cases in [ShakeUpView.svelte](../../../frontend/src/lib/components/phases/ShakeUpView.svelte) where the
spender's own screen outlives what it was for. The server refuses each wrong tap, so nothing is corrupted.

1. **An option picked but not sent, when the act moves on.** The draft (`pickedOption`, `pickedAssetID`,
   `pickedMarginaliaID`, `pickedTitleID`) is local state that a snapshot never touches, which is what lets a
   half-made pick survive a refresh. It isn't cleared when the act moves on from another device, so `announceReady`
   stays true and Announce is enabled with no chip lit. A woken phone that comes back to a later act meets it.
   Drop the draft, or disable the button, as soon as the snapshot's options (or `game.shake_up_category`) no longer
   contain the picked key. Test: move the act on from another page while a pick is unsent
   (`frontend/tests/e2e/helpers/sockets.ts` cuts and restores a page's socket for real).
2. **After an accepted abandon or Pay, the words flip and the buttons stay on** until the refetch lands (a second or
   two on a slow phone). `commit()` drops the saved words once the answer is accepted (`sent()`), and the field
   falls back to its prefill. A title commit keeps what was sent (`sentWords`); an abandon or a plain Pay on a title
   spend does not. A second tap answers "spend is not open in this table", and that error (`actionError`) is still on
   screen after the spend closes.
3. **After a title commit, the tiles stay pressable.** Picking another marginalia moves the tick (`pickedNoteID`)
   above the sent words, so the screen shows one marginalia ticked and another's words.

For 2 and 3: after an accepted answer the pay screen is done. Mark it done for that spend (a `sent` flag keyed by the
spend's id, as `sentWords` is), let it lock the buttons, the tiles and the field at once, and clear `actionError`
when the spend closes. Take what the answer needs before the `await`, as `commit()` does, because the broadcast and
the refetch can land first.
