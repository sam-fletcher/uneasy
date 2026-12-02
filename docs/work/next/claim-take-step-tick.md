---
title: "Prologue claim sheet: a take step wears a finished step's tick"
order: 99
---

**Ruled 2026-12-01** on the private canvas, page `r18`, row 9 (`R18-91-A`); the private decisions file has it
under "Screen anatomy" → "The retinue as cards (round 18)".

**Why.** The claim sheet numbers its steps by position (`ClaimChoiceModal.svelte`, `idx + 1` in the
`step-marker`), take steps included, but a take row draws no marker and no space for one. So the column reads
"✓, nothing, 3, 4": a number is used up without showing, and the take's title starts further left than its
neighbours. The owner ruled in the same round that a take is a finished step from the start (its title stays in
the main text colour, as built), so it wears a finished step's marker.

**Change.** Give the take row (`section.step.take`) the same `step-marker` square, filled with the tick, as a
done step (`.step.done .step-marker`). The other rows are unchanged: numbers stay positions, a done step shows
the tick. The column then reads "✓ ✓ 3 4". The take row stays a plain row (no caret, can't be opened).

**Verify** at 375px: a claim with a take between other steps, before and after finishing a step; a claim whose
take is "already yours; nothing to take". Before/after screenshots.

**Suggested model:** Haiku.
