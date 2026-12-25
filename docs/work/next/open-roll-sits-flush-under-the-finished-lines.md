---
title: "An open roll sits flush under the finished lines above it"
order: 352
---

On a plan's resolving card, "Waiting on alice" or "Your move" over an open roll has no gap above it: it touches
the rule under "alice prepared …". The other open steps have the 16px step gap. Seen at 375px on every plan roll.

`ResolvingCard.svelte` draws the roll inside `.done-steps`, the finished lines' list, and `planPanel.css` puts the
extra space only below that list. The roll is an open step (it carries its own heading), so it wants the same gap
above it as any other. Its place in the tree is deliberate (see the comment over the card's copy switch: the roll
answers for its own screen and stays live for a readied roller), so add the space without moving it into the copy.
