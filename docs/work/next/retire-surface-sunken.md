---
title: "Delete the sunken surface once the update banner's tint is ruled"
order: 60
---

`--color-surface-sunken` (and the primitive under it, `--neutral-900`) survived the colour cleanup
because two places still draw it and the style guide's recipe ("the page, or raised") doesn't say
which:

- **The update banner** (`UpdateBanner.svelte`) keeps its tint on purpose. What the tint becomes is
  the owner's call: `docs/work/questions/update-banner-tint.md`. Rule on it first, then change the
  banner's `background`.
- **The rank strip** (`shared/rankStrip.css`, drawn in Help and at the top of the retinue) fills its
  box with the sunken token. It is a box around something nobody can press, so the redesign's own
  rule says it should lose the box, not just the fill. Redraw it with the retinue's piece, or at
  least give it the page.

Then delete `--color-surface-sunken` and `--neutral-900` from `app.css`, and the sentence about
the leftover under "Surfaces" in `docs/STYLE_GUIDE.md`. `designTokens.test.ts` already fails if
anything still names a colour token that isn't defined.
