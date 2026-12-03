---
title: "Should a player still be able to raise or lower a Shake-Up spend after the reaction gate has closed?"
checked: "ADR-008 §2 (resolution starts 'when the reaction gate closes') and §4 ruling 5 (every other token-holder must adjust or pass; any adjustment resets all passes), RULINGS 'Shake-Up' ('The spender can't rush the commit'), and DECISIONS 'Screen anatomy'. They say what the gate is, what an adjustment does to the passes and that the cost can't fall below 1. None says whether adjusting stays open once the gate has closed and the spender is choosing Pay or Abandon, so no ruling settles it."
---

The server accepts an adjust or a pass from any non-spender with a token for as long as a spend is open, so
that includes the moment after the reaction gate has closed, while the spender is choosing Pay or Abandon on a
raised cost. This predates the copy work: before it, main already drew live Raise and Lower buttons there.

PR #260 draws such a reaction as the viewer's own live move ("Your move") under the copy of the spender's screen.
That is what the round-16 "optional move of your own" reading gives, but at this step it sits right under the
spender's Pay button. A raise there moves the cost while the spender is deciding, and clears every pass; the
spender can race it.

**What I did not check:** how the commit request behaves if it lands in the same moment as an adjustment (whether
it is refused, or pays the old cost). I changed no behaviour.

**Decision for the owner:** keep the window open after the gate closes (the spender may pay a cost that moves under
them, and ADR-008's "pay the extra or abandon" reads against it), or close it when the gate closes. Closing it needs a
server check on adjust and pass, and the client's `viewerReacts` follows the same rule.
