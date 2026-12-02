---
title: "One asset card everywhere: the retinue's tiles become the picker's cards"
order: 98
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

**Settled in round 18** (2026-12-01, private canvas page `r18`; the decisions file has it under the same
heading, "The retinue as cards (round 18)"):

- **The main-character swap** (`R18-11-A`, `R18-12-A-last`). "☆ Make main character" on a peer opens your
  current main character's card, scrolled into view (the peer's card shuts), in the card's pick-a-note-to-break
  mode. Picking a note only selects it. A main button, "Swap main character", commits, with Cancel beside it and
  a line under it naming the note that tears and saying it can't be undone. When it's the last note, round 13's
  red warning stays above it ("tearing it destroys them"). Today one tap on a note tears it at once
  (`confirmMcSwap`); that becomes pick, then commit. Outside the swap window the existing closed message stays.
- **Succession crowns** stay at the end of the titled note's line in the open card, and in the picker card's
  notes, as built. Not in the shut row.
- **The top of the sheet, in order** (`R18-80-A-own`, `R18-81-A-theirs`, `R18-82-A-zero`):
  1. The title row: the shape and the title, then **on someone else's sheet** the presence dot and words beside
     the title (wrapping under it when there's no room). **Your own sheet shows no presence.**
  2. On someone else's sheet, the reminders line, unchanged (a warning when no reminder can reach them).
  3. One status line: **"⚄ X/Y leveraged assets"** on the left (small capitals, always shown, even at 0/Y),
     **"Sets next scene"** on the right only while it's true. Y is live assets (not destroyed), so Y − X is the
     free dice. Grey with a grey die at 0; the leveraged orange from 1.
  4. The at-risk notice, your own sheet only, reworded: **"Z assets need marginalia. One break could destroy
     them."** (singular: "1 asset needs marginalia. One break could destroy it.")
  5. The rank strip, **unboxed**: a divider line above and below instead of the border (it lives in
     `rankStrip.css`; check its other users before changing the shared rule).

  The open card's red add line keeps its own wording ("Add a marginalia — one break could destroy her").

**Someone else's retinue, unchanged by round 18 otherwise:** the reminders line stays a warning when they can't
be reached (the owner: a missed reminder can stall the game). The owner-colour split inside pickable cards
stays as built.

**Boards to build from:** `R18-11-A` (swap), `R18-12-A-last` (last note), `R18-21-B` (crowns on the note line
only), `R18-80-A-own`, `R18-81-A-theirs`, `R18-82-A-zero` (the top). In `R18-80`–`82` the cards are drawn
without crowns in the shut row, which is right.

**Verify** at 375px: your retinue shut, one card open, adding and editing a note, renaming, the main-character
swap (pick, commit, the last-note warning, outside the window), an at-risk asset, a leveraged and a destroyed
one, 0/Y and X/Y, the focus player's "Sets next scene"; someone else's retinue, waited on (presence beside the
title, the reminders line under it) and not; the monarch's and a successor's crown in an open card; the picker
card in scene setup, in leverage mode (the dice roll) and in break-a-note mode. `/api/dev/crown` and
`/api/dev/tear-marginalia` reach the crown and at-risk states; the seeded game's row state has the swap window
open at scene setting.

**Suggested model:** Sonnet.
