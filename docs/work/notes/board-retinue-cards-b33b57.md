# Design board: the retinue as cards

Branch `claude/board-retinue-cards-b33b57`. A design board with the owner, private canvas page `r18` (two rounds,
rows 0–9). Tracker files only, no product code.

## What the board was about

Round 17 made the retinue's tiles into the one asset card (`next/asset-card.md`) but left three open points
(`questions/retinue-card-open-points.md`): where the main-character swap's note picker goes, where the succession
crowns go once notes are behind a shut card, and the top of the sheet. Four small questions rode along: the
reminders line on someone else's retinue, a player's colour inside pickable cards, the claim sheet's take-step
colour, and the duel's stake names. Row 0 is the retinue as built at 375px from three viewpoints (your own, bob
looking at alice's, the swap half done), shot on a dev game.

## Rulings (recorded in the private decisions file, "Screen anatomy" → "The retinue as cards (round 18)")

- The swap picks the note in the main character's own card, in its pick-a-note-to-break mode, then commits with
  a "Swap main character" button. Today a single tap tears.
- Succession crowns stay on their note's line in the open card, never in the shut row (the owner: the crown
  belongs to the note, and succession is too niche for the shut row's room).
- The top of the sheet: presence beside the title, on others' sheets only; then their reminders line; then one
  status line, "X/Y leveraged assets" always shown on the left (grey at 0, orange from 1) and "Sets next scene"
  on the right when true; a shorter at-risk notice; the rank strip between two lines instead of a box. The
  owner's additions: the X/Y count, moving presence and hiding it on your own sheet, the notice's wording.
- The reminders line on others' retinues stays a warning (a missed reminder can stall the game).
- Names inside pickable cards: kept as built, with no general rule recorded.
- The claim sheet's take title stays in the main text colour; the take now gets a finished step's tick, which
  the owner asked about after noticing the step column read "✓, nothing, 3, 4".
- Duel stake cards you tap name their asset in italic.

## Tracker changes

- Deleted five answered questions: `retinue-card-open-points`, `pickable-cards-name-colour`,
  `reminders-line-on-others-retinue`, `take-step-glyph-colour`, `duel-stake-names-italic`.
- Updated `next/asset-card.md` with the swap, crowns and sheet-top rulings, the boards to build from, and the
  viewpoints to verify. It no longer waits on anything (`marginalia-mark` merged in #208). Sonnet.
- Added `next/claim-take-step-tick.md` and `next/duel-stake-names-italic.md`, both Haiku.

## Open for the owner

Nothing.

## Left behind

Dev game 524 on `:8080` (alice, bob, carol) holds the renamed assets, notes, a crown and a destroyed peer used
for the row-0 shots; remove it with `plandriver cleanup` if it's in the way.
