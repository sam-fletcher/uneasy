---
title: "Help's dice example: what fills the help and interference dice?"
order: 61
---

Help's "Dice" figure (`HelpContent.svelte`, `dieFill`) fills the help dice with
`--color-chip-green-bg` and the interference dice with `--color-chip-red-bg`, as a second, quieter
cue beside the group label. They are the last two tinted-chip tokens, kept (with `--green-950` and
`--red-950`) because the style guide's recipe for the retired chip trios ("plain coloured text; a
control's border") doesn't cover a fill inside a drawing. The live roll panel does not tint its
dice that way, so the comment above `dieFill` ("matching DiceRollPanel's own red-tinted `.die.int`")
points at a class that no longer exists; fix it with the choice.

Pick one, then delete the two tokens and the "Two tinted fills, left over" block in `app.css`:

- draw the help and interference dice in `--color-surface-2` like the white ones, the group label
  above them being the cue (the rule that options stay uncoloured, and a die is a die);
- or keep a tint, and name it for its job.
