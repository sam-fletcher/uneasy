# Design board: the asset creation form, and one asset card

Branch `claude/board-asset-creation-1a663d`. A design board with the owner, private canvas page `r17` (four
rounds, rows 0–12). Tracker files only, no product code.

## What the board was about

`next/new-asset-preview-card.md`: the creation form's live preview card looked pressable while empty and
repeated the name and the note once filled. With the owner's agreement it also took up
`questions/rename-an-asset-affordance.md`. Dropping the card raised a bigger point from the owner: nothing then
said an asset was being made, and the retinue tile, the picker card and the form each drew an asset a different
way. Rounds 2–4 settled one look for all three.

## Rulings (recorded in the private decisions file, "Screen anatomy" → "Assets: the creation form and one asset card")

- The preview card goes. A deep-gold "[glyph] NEW PEER" sub-heading heads the fields, with no border or fill.
  Prompts are plain labels ("Name", "First marginalia").
- An arrival's name, decided at the pre-roll, is text under the sub-heading, not a field, and leaves the
  sentence above. The Prologue claim sheet puts the glyph in its step title and draws no sub-heading.
- One asset card everywhere, the picker card's shape: glyph before the name, and at the right the star (main
  character only), the orange die for leveraged, the secret eyes, a marginalia mark and count, the caret. The
  retinue becomes these cards; open, MARGINALIA and SECRETS sections edit in place, and the foot holds
  "Rename" and, on other peers, "Make main character".
- Renaming has no signifier on the name; it's a line in the open card.
- The marginalia mark becomes a folded sheet with two written lines, the tear's counterpart, in the log too.

## Tracker changes

- Deleted `next/new-asset-preview-card.md` (replaced by the build items) and
  `questions/rename-an-asset-affordance.md` (answered).
- Added `next/asset-creation-form.md` (Haiku), `next/marginalia-mark.md` (Haiku), `next/asset-card.md`
  (Sonnet, after the mark and after its open points), `questions/retinue-card-open-points.md`.

## Open for the owner

- `questions/retinue-card-open-points.md`: where the main-character swap's picker, the succession crowns and
  the top of the retinue sheet go with cards. A short design session may settle it before `asset-card`.
- `next/marginalia-mark.md` keeps the pencil for a resolving plan's quoted preparer words (they aren't a
  marginalia), under a family of its own. That split wasn't put to the owner; it's my reading, flagged there.

## Left behind

Dev games 513, 515–519 on `:8080` were used for the screenshots and cleaned up with `plandriver cleanup`.
