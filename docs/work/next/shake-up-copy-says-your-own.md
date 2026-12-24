---
title: "A watcher's copy of a Shake-Up spend labels the target card \"Your own\""
order: 353
---

In `phases/ShakeUpView.svelte`, the card a spend aims at, and the cards in the target picker, are labelled "Your own"
when `owner_id === screenPlayerID`. In a watcher's copy the screen player is the one spending, so the watcher reads
"Your own" on someone else's card. Design principle 10: in a copy a line about whose something is draws the name.

Fix: add `&& !copy` to each of those tests, so the card falls through to "Owned by <name>" (`OwnerLine`). The spend
card has the test twice, on `ownerLabel` and on `ownerNote`: change both, or a copy shows no owner line at all. The
picker already passes `showOwner`. The cards' at-risk red reads `viewerID={screenPlayerID}` and stays. Rows labelled
"You" (the pips and the roster) are labels and stay.

The view's own comments ("words, \"you\" included") say a copy reads as the spender's screen does; reword them with it.
