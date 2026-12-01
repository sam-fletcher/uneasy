---
title: "A marginalia mark: a folded sheet with two written lines, in place of the pencil"
order: 97
---

**Ruled 2026-12-01** on the private canvas, page `r17`, board `R17-120-glyph` (option B). The private decisions
file has it under "Screen anatomy" → "Assets: the creation form and one asset card". The owner signed the mark
off, as a new mark requires.

**Why.** The asset card needs a mark for its note count, beside the secrets' eye and count. The log's
marginalia mark is a pencil, which reads as "edit", and the card's "Rename" line will use a pencil. The tear is
already a torn sheet, so a whole sheet with writing on it is its natural counterpart: one mark means "a note"
everywhere.

**The change, in `LogMark.svelte`:** the `marginalia` family becomes a sheet with its top-right corner folded
and two lines of writing, on the 24-unit grid, stroked like the others:

```
<path d="M5 3h10l4 4v14H5z" />
<path d="M15 3v4h4" />
<path d="M8.5 12h7" />
<path d="M8.5 16h5" />
```

Check it at 16px in the log beside the tear, and at 15px. Update the tear's comment ("the hostile counterpart to
the pencil") to say "to the sheet".

**One use isn't a note:** `plans/ResolvingCard.svelte` marks the preparer's quoted words ("alice: “…”") with
the marginalia mark. Those are a player's written words, not a marginalia, so that line keeps the pencil, under
a family of its own (say `written`). It's the same drawing, so no new sign-off; say so in the PR.

**Verify:** the log with a marginalia added and one torn, and a resolving plan whose preparer left words, at
375px.

**Suggested model:** Haiku.
