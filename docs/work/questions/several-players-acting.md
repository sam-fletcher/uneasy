---
title: "When several players act at once, what does each of them, and a watcher, see? (a design board of its own)"
checked: "The private decisions file's 2026-11-29 block, which moved this here, and ADR-006's tiers; the who-line rulings of 2026-11-24. None covers several players acting at once."
---

The owner's starting point: a watcher sees a 1:1 read-only copy of what the acting player sees, with
grey where the actor has gold. Not a custom version of the play area inside a disclosure row.

Propose Decree is the case that raised it. Everyone ranked below the proposer decides at once whether to
leverage an asset to join, and a player who owes no decision sees every undecided player's picker,
greyed and stacked (`ProposeDecreePanel.svelte`, the `pendingDeciderIDs` loop). The questions:

- Does a watcher gain anything from those pickers? Do the assets inform what they will do next?
- A rule such as "when it's your move, you're never a watcher, even if others are also acting".
- When you watch several players acting, do you see one of them, or each as its own section with its
  own heading?
- Should the who-line's "also …" name only the player whose view you can see ("Your move · also
  others", "Waiting on alice · also others")? The clocks on the player chips already list everyone the
  game waits on.

Find the other places several players act at once before drawing: simultaneous reveals, a war's
surrender claims and the Shake-Up's reactions are candidates.
