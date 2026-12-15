---
title: "An outsider's Join pick is wiped when the payer changes under it"
order: 322
---

At a war's cost of battle the play area draws the war's panel as a copy of the
first player the game waits on (`takeoverCopyOf` in `MainEventView.svelte`), and
wraps it in `{#key takeoverCopyOf}` (lines 649 and 665) so that when the first
payer pays and the copy moves to the next, the step is drawn fresh. The viewer's
own optional move, the Join chips, is inside that panel (`war/WarJoin.svelte`:
`pick`, `selections`). When the payer changes, the key changes, the panel
remounts, and `WarJoin`'s `pick` and half-filled payment are gone. They stay gone
until the player taps again. It happens on `main` too.

Found in the review of the war-hold PR, from the one failure of
`make_war.spec.ts` "cost of battle: an outsider joins and pays in one tap, and
the opponent who had paid pays again" in a full run of 485 specs on 2026-12-15:
after carol tapped Join, "Joining now is this row's cost of battle, paid against
each opponent: now bob." never showed in 5 seconds. The spec taps Join right
after bob's payment, so the tap can land before the row state that moves the
copy from bob to alice. The reviewer forced the other orders (a stale wars list
with the panel's own read late, its read failing, a list failing) on both builds,
and the line always corrected itself, so this is the likely cause but not proven.
It passed 11 of 11 on its own, so it needs the row state held back until after the
tap (`slowRowState` in `frontend/tests/e2e/helpers/stepFrames.ts`) to fail every
time.

What it should do: an outsider's pick, and any half-filled payment or form,
survives the payer changing, while the copy of the payer's own controls is still
drawn fresh. Look at every other `{#key takeoverCopyOf}`, or a remount like it,
around a panel where the viewer has controls of their own.
