---
title: "Give the Help panel a round of polishing"
order: 97
---

The Help panel (`HelpContent.svelte`, opened by `HelpButton` and `helpPanel.svelte.ts`) hasn't had
a pass since the redesign. Give it one: its layout, headings and figures against the screen-anatomy
rules and `docs/STYLE_GUIDE.md`, at 375px.

Start by shooting every section and showing the owner what you'd change, because what "polished"
means here is the owner's call. This may be a design board rather than a build.

Two existing items touch Help, so take them in the same pass:

- `help-dice-fills`: what fills the help and interference dice in the Dice figure.
- `retire-surface-sunken`: the rank strip (`shared/rankStrip.css`) is drawn in Help, in a box it
  shouldn't have.

**Model:** Opus for the design half; the build after it can be Sonnet.
