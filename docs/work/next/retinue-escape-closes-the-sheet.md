---
title: "Escape in a sheet's field closes the whole sheet, and the words typed in it"
order: 140
---

`RetinueSheet` closes on a window `keydown` of Escape, so Escape inside any field in a sheet cancels the
field and closes the sheet in one press. The retinue's own editors now stop the key (note, secret, rename),
but `SuggestionPicker` (the "+ Add a marginalia" field) has no Escape handler of its own, and every other
sheet has the same shape. Decide once: either a sheet ignores Escape that came from a text field, or each
field that has a Cancel stops the key. A phone has no Escape key, so this matters for keyboards only.
