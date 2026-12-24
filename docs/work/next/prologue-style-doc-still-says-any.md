---
title: "Prologue style page: a slot with no asset reads ALL, and nothing is held or spent"
order: 365
---

`docs/style/components/prologue.md`, the bullets "A dash is a slot that brings no asset" and "The screen never says
“wild”", still describe the screens from before points replaced ANY, so they would mislead whoever builds there next:

- They give a slot with no asset the code ANY, and "ANY TRACK" in its detail row. The tile and the claim sheet show
  ALL (`ALL_CODE`, `frontend/src/lib/prologue/choosing.ts`); ANY stays on a heart's slot only.
- They speak of ANY as something a player holds, spends and counts ("ANY 3", "2 ANY"). Nothing is held or spent
  ([the Prologue's rulings](../../rulings/prologue.md), "Nothing is held or spent any more").

Read the screens before rewriting: the rest of the page was not checked.
