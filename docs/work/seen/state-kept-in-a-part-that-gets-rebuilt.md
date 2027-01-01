---
title: "A pick, a busy mark or an error line is kept in a part of the page that gets rebuilt under it"
left: 2026-12-31
---

A step is drawn inside a copy of another player's screen, or under a `{#key}`, and is rebuilt when that player or key
changes. Whatever the step's own component held goes with it. Each fix so far moved that one piece of state up, outside
the part that is rebuilt.

## Sightings

- 2026-12-15 (#510, fixed): Make War, an outsider's Join pick was wiped when the payer changed
- 2026-12-29 (#680, fixed): Host Festivity, the host's lost Make and a guest's Roll and Insist lost their busy mark or error line when the next guest's turn came
- 2026-12-29 (#680, open): Host Festivity, a refused Make's line still goes when the card is rebuilt: the host picks a centered peer just as a guest takes it, and is left with no pick and no line; read, not run
