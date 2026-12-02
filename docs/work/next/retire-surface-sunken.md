---
title: "Delete the sunken surface once the update banner's tint is ruled"
order: 60
---

`--color-surface-sunken` (and the primitive under it, `--neutral-900`) survived the colour cleanup
because one place still draws it and the style guide's recipe ("the page, or raised") doesn't say
which:

- **The update banner** (`UpdateBanner.svelte`) keeps its tint on purpose. What the tint becomes is
  the owner's call: `docs/work/questions/update-banner-tint.md`. Rule on it first, then change the
  banner's `background`.
- ~~The rank strip~~ is done: `shared/rankStrip.css` lost its box and fill for a line above and below
  (the asset-card item), in Help and the retinue alike. Only the banner draws the sunken token now.

Then delete `--color-surface-sunken` and `--neutral-900` from `app.css`, and the sentence about
the leftover under "Surfaces" in `docs/STYLE_GUIDE.md`. `designTokens.test.ts` already fails if
anything still names a colour token that isn't defined.
