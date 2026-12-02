---
title: "Should a take row's tick be read aloud as \"check mark\", as a done step's already is?"
checked: "DECISIONS 'Screen anatomy' (the marker: a filled square is the tick for a done step; 'a square, not a circle' for which one) and the disclosure standard in shared/tapRow.css (the row is a button only when it opens). Neither says what a screen reader hears from the marker. The ruling of 2026-12-01 (a take is a finished step from the start) says the take wears the done tick, not how it is announced. So nothing settles it."
---

The take row now wears the same ticked square as a done step (`ClaimChoiceModal.svelte`). The tick is a
plain "✓" in a span, so a screen reader announces "check mark" before the take's title. A done disclosure
step does the same today, so the two match. Nothing in the rulings or the design principles says whether the
tick should be read aloud on either row or hidden from speech (`aria-hidden`) on both.

Options: keep it read as built (consistent with done steps); hide the tick on every ledger row (the number
and the title then carry the step, and a finished step is announced by its title alone). Not changed in this
piece: it changes every done step's announcement, not only the take row.
