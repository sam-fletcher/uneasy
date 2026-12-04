---
title: "Is this the wording for how a Shake-Up reaction works, in 'About the Shake-Up'?"
checked: "Rulings (Shake-Up: sealed rounds), ADR-008 and its 2026-12-03 amendment, the decisions file's 'Reacting to a Shake-Up spend', the style guide. They rule how a round resolves, not what the page tells players; nothing on the page explained sealed rounds, and the book's one-line rule stays verbatim in 'What can happen?'."
---

The deploy switches every live Shake-Up to sealed rounds, and nothing on the page said how they
work. `ShakeUpView.svelte` now has a second paragraph in the "About the Shake-Up" disclosure and a
new sentence on the announce form. Both are paraphrase (no book text), and the "What can happen?"
list is untouched. Approve the wording or change it:

> After a choice is announced, every other player with tokens for the act picks once, unseen: raise
> the cost, lower it, or let it stand. A pick can be taken back until the last one is in, and then
> all the picks are revealed together. The extra can't go below 0, or past the first amount the
> chooser can't pay; the part of a pick that runs past either end becomes a counteract, which
> cancels up to that many of the other side's moves, and only if they are needed. Tokens that would
> carry the extra past an end, and counteracts that aren't needed, are never spent. If both sides
> spent and someone still holds a token, another round starts from the new cost. Otherwise the
> chooser pays the extra or abandons the choice, and an extra they can't pay forces them to abandon it.

The announce button reads "Announce: spend 1 token" (the owner may reword it at review; it must stay on one
line at 375px). The announce form says: "Pick one option. It costs one token. Then everyone else with tokens picks
once, unseen: raise the cost, lower it or let it stand."

Also for the owner: `BUFFET_ALWAYS` in "What can happen?" still reads "Others may spend their own
tokens to raise or lower the cost by 1 per token. Turn order loops until everyone is out." It is the
book's own wording and is still true per token, so it was left alone. Say if it should change.
