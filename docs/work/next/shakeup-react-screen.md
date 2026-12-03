---
title: "Shake-Up: the reaction and pay screens (sealed rounds)"
order: 155
---

The screens for `shakeup-sealed-rounds`, which this needs. Ruled by the owner on design board
r21 (2026-12-03). The private decisions file has the full anatomy under "Reacting to a Shake-Up
spend", and the canvas page `r21` has the boards: rows 13–15, `R21-130` to `R21-154`.

## The change

- **Headings.** "React to the choice" for reactors, "Pay or abandon the choice" for the spender.
- **Order.** About the Shake-Up (shut), the act track, What can happen? (shut), then gold
  sub-headings: THE CHOICE, TOKENS FOR ESTEEM (the act's name), CHANGE THE COST. The spender's last
  section is THE EXTRA COST.
- **Token pips** per player, emptying from the right: full, held for a counteract (gold ring),
  about to be spent by your set move (hollow), spent (faint). Others' unspent pips are dotted while
  a round is open.
- **The cost line** (no label). It is centred on the extra where the round started, and reaches as
  far as your tokens do. The numbers underneath count the extra, negative to the left. The
  spender's pips sit over each stop she'd pay, and the first stop she can't pay is an empty pip
  under "CAN'T AFFORD" on two lines. Your move is drawn on the line: solid for a raise or lower,
  dashed for a counteract (either direction), each with an arrowhead. The old stop is ringed and the new
  one is the large orange figure, as in `DifficultyPiece.svelte`.
- **Finished rounds** are drawn only once a second round opens, under grey ROUND N sub-headings.
  Each is centred on where its round started and as wide as its arrows, with raises just above the
  line and lowers just below.
- **One −/+ row.** The number sits on the same vertical axis as the line's centre and the button.
  The words sit in equal columns either side: "Counteract any raises" (two lines) while the extra
  is 0, "Lower" above 0, and "Raise".
- **The main button** is centred and always one line: "Let it stand", "Raise by n", "Lower by n",
  "Counteract up to n raise(s)", "Lower by n & counteract up to m raise(s)", "Raise by n &
  counteract up to m lower(s)".
- **The spender's THE EXTRA COST** is a line from 0 to her remaining tokens, evenly spaced, with her
  pips over the numbers she'd pay and the cost in the large white figure. "Pay n more" and "Abandon"
  sit centred under it. The orange "raised cost" notice goes; the red forced-abandon notice stays.
- **After picking, a reactor keeps their own live screen** until the round resolves (`R21-155`).
  The main button becomes the Prologue closing's green "Ready ✓ (tap to undo)" (`ClosingStage.svelte`,
  `.done-btn.active`); −/+ are shut until it's tapped; a line under it says what you picked; your
  move stays on the line and your held pips keep their rings. Tapping it withdraws the pick and
  reopens the controls.
- **Watchers** (the spender, and anyone without tokens) see the grey copy of the first waiting
  player's screen, with picks hidden.
- **The line gets a one-sentence text equivalent** for screen readers, e.g. "Cost 1 extra. Your
  move lowers it to 0 and counteracts up to 1 raise. carol can pay up to 2."

## Files

`frontend/src/lib/components/phases/ShakeUpView.svelte` (the reaction and commit steps). New
shared pieces for the line and the pip rows: grep `frontend/src/lib/components/shared/*.css` for
class names before naming. `frontend/src/lib/api/shakeup.ts`. `shakeUpCopy.test.ts`,
`frontend/tests/e2e/shake_up.spec.ts` and `shake_up_copy.spec.ts`.

## Deploy effect on a spend open mid-reaction

Lands with `shakeup-sealed-rounds` (see there). An open spend shows round 1 with nothing picked.

## Done when

- The reaction screen matches `R21-150` (round 1), `R21-151` (round 2), `R21-152` (a counteract against lowers) and `R21-155` (picked, waiting),
  and the pay screen matches `R21-153`. Shown at 375px with before-and-after screenshots, for a
  reactor, a watcher and the spender.
- Every button label fits one line in a 343px body.
- Unit tests pin the line's drawn state (centre, reach, the spender's pips, CAN'T AFFORD, the
  move) through data attributes, like `pieceTestKit.ts` does for the difficulty piece. The e2e
  specs play a two-round spend as three players.
