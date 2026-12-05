---
title: "Should table-talk's name inside a scene be 12px, since the ruled 13px is not on the type scale?"
checked: "Read the private 'Speaking in a scene' ruling (13px name, 14px words, PlayerShape unchanged in size), STYLE_GUIDE 'Type, gaps and corners' and scaleTokens.test.ts (five text sizes, no sixth), and the PlayerShape floor (12px). The ruling gives 13px and the scale has no 13px, so the choice between 12 and 14 is the owner's."
---

Inside a scene, a table-talk byline's name is set smaller than a peer's name, as the
owner ruled, but the ruling says 13px and the type scale has no 13px step.

- 12px (`--text-label`, the timestamp size): what the build uses now. It is the step below
  14px, so the name is clearly quieter than a peer's.
- 14px (`--text-small`): the same size as a peer's name, so only the colour and the
  tint would say the aside is quieter.

The PlayerShape beside the name stays at 12px, its floor; the ruling's 10px would break
the floor the component documents.
