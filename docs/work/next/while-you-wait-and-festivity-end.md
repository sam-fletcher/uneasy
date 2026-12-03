---
title: "Watcher copies: “While you wait” over your own move; Host Festivity's End is the host's step"
order: 65
---

Ruled by the owner on 2026-12-03 (private DECISIONS, Several players acting: "The optional move's
heading" and the amended "Edges" bullet).

1. **The optional move's heading.** Below a copy, a viewer's own optional move opens with
   **"While you wait"** in bright gold, styled like the who-line's "Your move", followed by the move's own
   step heading **at full heading size**, worded as it would be if the game were waiting on them. It
   replaces the `<h3 class="sub-heading">Your move</h3>` in the three `own-moves` blocks:
   `phases/ShakeUpView.svelte`, `plans/HostFestivityPanel.svelte` and `plans/MakeWarPanel.svelte`.
   "Your move" there read as "the game is waiting on you".
2. **Host Festivity's End the event.** The server accepts End only once every guest has settled, and the
   game then waits on the host alone, so End is not an optional move. On the host's own screen it is
   the step's main button, in the body. A guest sees the host's screen as a copy, so End is drawn there
   greyed and does nothing, as every actor button in a copy is. It never appears under "While you wait":
   drop `showEnd` from the copy's `own-moves` block and draw it in the copy's body.

Same file in both parts, so one session. Check each at 375px as the waitee and as a watcher
(`drive-plan`), the Shake-Up and a war join included.
