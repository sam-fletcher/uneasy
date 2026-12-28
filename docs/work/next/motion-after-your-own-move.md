---
title: "Right after your own move: a step that opens a new panel settles in too"
order: 344
---

**Built** (see [the style guide's motion page](../../style/motion.md), "Right after your own move"): the copy's dim,
the next step settling in inside one plan's card and the Shake-Up, and a Prologue claim's name landing. Make War has no
card and only dims; Host Festivity has one body and never settles.

**Left:** a step that opens a new panel (a scene to preparing a plan, one plan's card to the next, a re-aim to its
plan's panel, the Prologue's choosing to its closing). The design session didn't draw this one: the general rule of
[Motion](../../decisions/screen-anatomy/motion.md) covers its heading, and the session's reading, not put to the owner,
was the same settling in for its body. Today it arrives in one frame.

**Why `shared/StepCell.svelte` doesn't cover it:** it settles a body that changes while the cell stays mounted. A new
panel mounts with its own cell, and the old one has gone before there is anything to take a picture of. So the choice
is a rise as the new panel mounts (`ownMove.active()` and `useTableMotion().watching()` both say yes then), with the
old panel simply gone, or a cell above the panels that holds both.

**Traps:** panels load their code lazily, so "mounted" isn't "drawn"; a new step opens at its top (`newSteps` in
`MainEventView`); a plan's card arriving from someone else's move must still arrive still.
