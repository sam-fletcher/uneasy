---
title: "The leverage die on an asset card does not say which asset, and sits inside the header button"
order: 357
---

On the dice roll, each of your assets has a die toggle at the left of its card. A screen reader hears
"Leverage this asset for +1 die" on every one, with no asset name, and the toggle is a control inside the
header button, whose children are not reliably offered on their own. Read in the code, not tried with a
screen reader.

**Where it is.** [AssetCardSelectable.svelte](../../../frontend/src/lib/components/AssetCardSelectable.svelte),
the `.lev-tap` span (`leverageMode`, used by DiceRollPanel).

**What the pick box beside it does now.** It is the header button's sibling, laid over the button's first
column, and named by its card. The die can follow the same shape. Check the chip's 44px `::after` and that a
watcher's copy still blocks it (`copyGuard.ts`).
