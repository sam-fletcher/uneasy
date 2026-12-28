---
title: "When a rumor about the roller's own asset backfires, does \"about them instead\" read right?"
checked: "The roll's sheet ruling, and the sentences approved 2026-12-27: they cover only an asset someone else owns. Chat and the action log rules that a peer is \"them\", which is about assets, not players. docs/style says nothing on a second mention."
---

On a marred Spread Rumors roll, the roll's sheet says who writes the rumor that comes back: "Next, bob writes the rumor
that spreads about you instead." A rumor can be about the preparer's own asset, and then writer and subject are one
player, which none of the approved sentences covered.

- **As built** (the coordinator's choice): the preparer reads "Next, you write the rumor that spreads about you
  instead." Everyone else reads "Next, alice writes the rumor that spreads about them instead."
- **"themself"**: "Next, alice writes the rumor that spreads about themself instead." It can't be read as some third
  player, and it is a less common word.
- **Leave the sentence out** in this case, and let the button alone say where the player is going.

The sentence is in `frontend/src/lib/rollNext.ts` (`spreadRumors`), with its cases in `rollNext.test.ts`.
