---
title: "Shake-Up: a reactor's controls stay live after an accepted pick if the read after it fails"
order: 344
---

`pick()` and `withdraw()` in
[ShakeUpView.svelte](../../../frontend/src/lib/components/phases/ShakeUpView.svelte) wait for `refresh()`,
which resolves even when the read failed, then clear `busy`. The screen still draws the old `my_pick` until
a read lands (the move's own event, or the retry a few seconds later): after a pick the stepper and the main
button are live again, and after a withdraw the button still offers the undo. A second tap is refused and
reads again, so nothing is lost, but the player may think the first tap didn't go.

The announce and pay screens file an accepted answer under its step (`lib/shakeUpStep.ts`) and lock until
the step ends. A pick's step doesn't end when it is accepted (it can be taken back), so it needs its own
rule: for example, lock until a read newer than the answer lands.
