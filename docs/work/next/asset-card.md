---
title: "One asset card everywhere: the retinue's tiles become the picker's cards"
order: 98
after: next/marginalia-mark.md
---

**Ruled 2026-12-01** on the private canvas, page `r17`, rows 9–11. Boards: `R17-110-r4-shut` (your retinue,
shut), `R17-111-r4-open-mc` and `R17-112-r4-open-peer` (open), `R17-113-r4-add` (adding a note),
`R17-114-r4-rename` (renaming), `R17-115-r4-picker` (the picker card), `R17-93-cards-theirs` (someone else's
retinue; its pips are superseded by row 11). The private decisions file has it under "Screen anatomy" →
"Assets: the creation form and one asset card".

**Why.** The retinue tile, the picker card and the creation form each drew an asset differently (type as a
word, as an icon at the right edge, and not at all). One card with modes makes an asset look the same
everywhere, and a shut card is one row, so a retinue of six fits where two tiles did.

**The card** (`AssetCardSelectable.svelte`, the picker card today):

- **Shut row:** the type glyph, then the name (it wraps, never cut off), then at the right: the filled star on
  the main character only, the orange die if leveraged, the secret eyes (readable, then hidden), the marginalia
  mark (`next/marginalia-mark.md`) with the count of intact notes, and the caret. The count and the caret are red
  when one break could destroy it, on your own cards only.
- **The type glyph moves** from the right-hand cluster to before the name; no type word anywhere.
- **"Leveraged" becomes the orange die alone**, labelled "Leveraged" for screen readers. A recorded departure
  from the header comment's "status reads as words": update the comment. "Destroyed" stays a word under the
  name.
- Boxed in the warm piece border, as now.

**Your retinue** (`RetinueView.svelte`) draws your assets as these cards, all shut to start. Open:

- A MARGINALIA sub-heading; each note a line (tap to edit it, in place, with Cancel and Save; no edit mark);
  "+ Add a marginalia" opens the suggestion field in the place the note will take. At risk, that line is red
  and says why: "Add a marginalia — one break could destroy it" (check the wording against the at-risk notice).
- A SECRETS sub-heading; each secret you can read with the eye; "N more, hidden from you" with the struck eye;
  "+ Write a secret" (replaces the boxed "+eye" button and its panel).
- A foot row: "✎ Rename" on the left (the card's name becomes a field across the row, with Cancel and Save);
  on your other peers, "☆ Make main character" on the right. The outline star leaves the shut row.

**Someone else's retinue:** the same cards with nothing to edit: no add, write, rename or make-main lines, no
red. The eyes say what you can and can't read.

**Before building, settle** `questions/retinue-card-open-points.md` (where the main-character swap's
"tap a note to tear" picker goes, the succession crowns, the top of the sheet). A short design session may be
the way to do that. Related, still open: `questions/pickable-cards-name-colour.md`,
`questions/reminders-line-on-others-retinue.md`.

**Verify** at 375px: your retinue shut, one card open, adding and editing a note, renaming, the main-character
swap, an at-risk asset, a leveraged and a destroyed one; someone else's retinue; the picker card in scene setup,
in leverage mode (the dice roll) and in break-a-note mode.

**Suggested model:** Sonnet, after the open points are settled.
