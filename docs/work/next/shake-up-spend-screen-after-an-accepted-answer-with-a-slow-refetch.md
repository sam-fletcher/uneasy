---
title: "Shake-Up: after an accepted Pay, Abandon or title commit, the pay screen stays live until the refetch lands"
order: 346
---

Both are cosmetic, and both last only as long as the spend's refetch takes (a
second or two on a slow phone). They were found reviewing the full-peer title pick.
The server is right each time; the screen is briefly wrong about what it can still do.

1. **After an abandon (or Pay), the words flip and the buttons stay on.** In
   [ShakeUpView.svelte](../../../frontend/src/lib/components/phases/ShakeUpView.svelte)
   `commit()` drops the saved words as soon as the answer is accepted (`sent()`),
   and the field falls back to its prefill until the refetch shows the spend closed.
   A title commit keeps what was sent on screen (`sentWords`); an abandon or a
   plain Pay on a title spend does not, so typed words show as the prefill for that
   moment. Pay and Abandon also stay enabled, so a second tap answers "spend is not
   open in this table", and that error (`actionError`) outlives the spend: it is
   still on screen after the spend closes.

2. **After a title commit, the tiles stay pressable.** Picking another marginalia in
   the gap moves the tick (`pickedNoteID`) above the sent words, which stay as they
   were (`wordsSent`), so the screen shows one marginalia ticked and another's words.

The shape of the fix: after an accepted answer the spender's pay screen is done, so
mark it done for that spend (a `sent` flag keyed by the spend's id, as `sentWords`
is) and let it lock everything on the screen at once: the buttons, the tiles, the
field; clear `actionError` when the spend closes. Take what the answer needs before
the `await` (as `commit()` now does), because the broadcast and the refetch can land
first.
