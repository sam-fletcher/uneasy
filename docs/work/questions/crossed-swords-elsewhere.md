---
title: "What should replace the crossed swords in the rest of the log?"
checked: "Chat and the action log (the crest's retirement kept the swords on hostile asset lines), Log marks (the hostile-verb amendment), Colour (blue is something to gain, orange includes leverage, red is loss) and The Prologue's chat read. The last drops the swords from Prologue claims only and leaves the rest open. For a design board."
---

From the owner, 2026-12-27: the crossed swords are "a source of friction". They take the place of the asset's type icon,
and neither the picture nor what it stands for is clear. [The Prologue's chat](../../decisions/the-prologues-chat.md)
removes them from claims: a take keeps the asset's type icon, in blue, with "Took … from" beside it.

They remain on three log lines in the rest of the game (`HOSTILE_MARKS` in `lib/chat/chatFeed.ts`; the `seize` drawing in
`LogMark.svelte`):

- **taken** (`asset.taken`): Exchange Courtiers' swaps and Spread Rumors;
- **destroyed** (`asset.destroyed`);
- **leveraged by force** (`asset.leveraged`): Spread Rumors.

The owner's ideas, offered as ideas only: a taken asset is always blue; a forced leverage is red instead of orange; a
destroyed asset gets a glyph of its own, or is red; and so on.

To weigh on the board:

- Blue means something to gain. In the Prologue the line speaks for the player who claimed. Elsewhere the same line is
  read by the player who lost the asset.
- Orange already marks a leveraged asset on its card, so red on the log line would give one state two colours, unless
  red is for the act of forcing it.
- Red is loss, and war's mark and a demand's hand already wear it in the log.
- The type icon needs the asset's type for these lines too, which `assetTypeForLogPost`
  doesn't look up for them today.
- If no line wears the swords, the drawing goes, with its cell on the style guide page.
