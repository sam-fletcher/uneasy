---
title: "Give the Help panel a round of polishing"
order: 97
---

The Help panel (`HelpContent.svelte`, opened by `HelpButton` and `helpPanel.svelte.ts`) hasn't had
a pass since the redesign. Give it one: its layout, headings and figures against the screen-anatomy
rules and `docs/STYLE_GUIDE.md`, at 375px.

Start by shooting every section and showing the owner what you'd change, because what "polished"
means here is the owner's call. This may be a design board rather than a build.

Done already, so the pass need not redo it: the rank-chip item took the word "status" out of Help's
Rankings tab (the example strip is now the rank chip, and the caption says rank only). Nothing else
here about "status" is left to do.

Two existing items touch Help, so take them in the same pass:

- `help-dice-fills`: what fills the help and interference dice in the Dice figure.
- `retire-surface-sunken`: the rank strip (`shared/rankStrip.css`) is drawn in Help, in a box it
  shouldn't have.

**Model:** Opus for the design half; the build after it can be Sonnet.
