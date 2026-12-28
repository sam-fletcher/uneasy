---
title: "Right after your own move: the page dims, or the next step settles in"
order: 344
---

**What to build is ruled:** [Motion](../../decisions/screen-anatomy/motion.md), "Right after your own move" (owner,
2026-12-27), with every duration. Read it and the general rules above it first. Boards `D6-…` are on a private canvas.
It doesn't wait for [roll-sheet](roll-sheet.md), except for the last point.

**Today** both changes are one frame, while the clock and the heading above already move.

- **The same screen passes to someone else** (a Prologue claim is the clearest): your name lands on the tile and, as
  the clock starts to leave your chip, the page dims in place into the copy. The copy is one filter and one opacity on
  `[data-watching]`'s children (`app.css`).
- **The plan's next step takes the place of yours:** yours fades, the next rises 8px into its place, live if it's
  yours and already faded if it isn't. Seen in Seek Answers: "Apply choices" swaps the whole body under a heading that
  turns.
- **A step that opens a new panel** (from a scene to preparing a plan, say) wasn't drawn. The general rule covers its
  heading. The design session's reading, not asked: the same settling in for its body.
- **Nothing moves behind the roll's sheet.** When your tap is the last before a roll, only the sheet moves.

**Traps**

- **Only for the player who tapped.** The same change from someone else's move arrives still, so the page must know
  that the move it is drawing is its own. The live message can land before or after the answer to the tap.
- **The next step works from its first frame,** and the one leaving is `inert`, as `LedgerTurn` does it, so a second
  tap can't reach it.
- **The two bodies differ in height.** Lay them in one grid cell so nothing below jumps twice, and keep the page's
  scroll as today: a new step opens at its top (`newSteps` in `MainEventView`), and a claim doesn't scroll.
- **The fade sits on different boxes** as a player's own part moves in and out of the copy (the rule in `app.css`). A
  box that keeps its place dims; it mustn't flash.
- **The gate:** ask `useTableMotion()`, as every moving piece does.

**Done when** browser tests hold the answer and see each change start only once the server has confirmed the move, a
watcher of the same move sees no motion, a control in the new step works at once, and reduced motion only fades.
Update [the style guide's motion page](../../style/motion.md).
