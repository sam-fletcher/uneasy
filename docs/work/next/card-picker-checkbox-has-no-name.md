---
title: "The checkbox that picks an asset card has no name for a screen reader"
order: 355
---

On every card a player picks from, the tick box says nothing about which card it ticks. Chrome's accessibility
tree for one card in Make Demands' leverage picker (Playwright's `ariaSnapshot`, 2026-12-16):

```text
- button "Holding alice's holding 1":
  - checkbox
  - img "Holding"
  - text: alice's holding 1
```

So a screen reader moving to the box hears "checkbox, not ticked" and no asset. The box is also a focusable
control inside the header button (which opens the card), and a button's children are not reliably offered
on their own, so on some screen readers it may not be reachable at all. Not tried with a real screen reader.

**Where it is.** [AssetCardSelectable.svelte](../../../frontend/src/lib/components/AssetCardSelectable.svelte)
draws three `role="checkbox"` spans with no `aria-label`: the header's (`selectable`), a marginalia line's, and
the one on a card with no marginalia (the last two in marginalia-pick mode; read in the code, not captured).

**Which screens.** Everything that uses [CardPicker.svelte](../../../frontend/src/lib/components/plans/CardPicker.svelte)
(`git grep -l "<CardPicker" -- frontend/src`): the preparation forms and resolution steps of the plans, the break
pickers, Make War's cost of battle and surrender, the Make Demands leverage and retarget forms, choosing a main
character, the Main Event and the Shake-Up. The scene setup form and the Shake-Up also use the card directly.

**Done when** each box is named by its card (and line), and the header's box is no longer inside the button.
A test can then find a card by `getByRole('checkbox', { name })`: `make_demands.spec.ts` finds one by its text
today.
