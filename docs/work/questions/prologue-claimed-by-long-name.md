---
title: "On a claimed Prologue tile, should a long claimer's name end in \"…\" to keep the tile one height?"
checked: "The private decisions file: Screen anatomy, 'The Prologue's tile grids' (2026-12-07) rules that 'Claimed by' takes the slots' place so a claimed tile stays the height of the rest, but says nothing of a long name; 'Screens outside a plan' rejected cutting names at about eight letters on the end screen, a different screen and job. docs/STYLE_GUIDE.md 'Inline text' and PlayerName.svelte let a labelled name wrap, and name no truncation rule for tiles."
---

Since the tile grids went to two columns (PR #370), a claimed tile shows "Claimed by"
with the claimer's shape and name in place of its card slots, so it stays the height of
its neighbours. A username can run to 20 characters. At 344px, "Claimed by" with a name
that long wrapped onto a second line and made that tile (and its row) 92px against 64.

As built, the name ends in "…" so the line never wraps: a 20-character name shows about
its first 6 letters at 344 (more at 440). The full name is still in the tile's accessible
name ("Near the Enemy, claimed by …") and in the line the tile's expansion shows.
This was the build session's call, not a ruling.

Options:

- **Keep "…"** (as built): every tile one height; long names are cut on the tile.
- **Let it wrap:** the name is always whole; a tile claimed by a long-named player
  stands taller than its row, as "Both already yours" does.
- **Shorter words:** drop "Claimed by" for the shape and name alone, which fits about 18
  letters at 344 — but the words are what say the tile is taken, beside its faint name.
