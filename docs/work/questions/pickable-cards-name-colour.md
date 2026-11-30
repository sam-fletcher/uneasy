---
title: "Inside a card you can pick, does a name keep its player's colour or take the card's?"
checked: "Style guide 'Inline text' (the exceptions table and the paragraph under it) read: it says a control's text colour wins inside a button or chip, and a name in faint text keeps its colour, but never says which a pickable card is. The 'Screen anatomy' decisions and the rulings were searched for a card-specific ruling and found none."
---

Two kinds of card you can pick sit side by side in a plan, and they now differ:

- **An option card** (`OptionCard`: a Make Demands option, a plan to aim at, "Defer — counter the next plan wren
  prepares") is a button, so a name inside it takes the card's colour (`inlineText.css`, `.option-card
  .player-name { color: inherit }`), as inside a chip.
- **An asset card** (`AssetCardSelectable`: "Owned by wren" under a peer in Chronicle Histories, Seek, the
  festivity pickers) keeps the player's colour on the name, while the card is enabled. A card that can't be
  picked is faint throughout, the name included.

Both are cards you tap to pick. Which way should a pickable card go: the player's colour on every name, the
card's colour on every name, or the split above (option cards one way, asset cards the other)? The screenshots in
PR 169 show one of each (the "Defer" card, and Chronicle Histories' "Owned by" lines).

If the answer is "the card's colour", `AssetCardSelectable`'s owner line follows the card (one more selector in
`inlineText.css`). If it is "the player's colour", the `.option-card` rule goes, and the "Taken by <name>" card
on a Make Demands watcher's board keeps its player colour.
