---
title: "A table that has just drawn paints one empty war frame when a spoils take hands over"
order: 338
---

Found while moving the specs from #505 and #506 onto `visitTable`. The spec
`step_handoff.spec.ts` "two claimants taking their spoils inside one socket lag"
passes with a plain `page.goto`, and fails every time (3 of 3, alone) once the
same line is `visitTable(page, g.gameID)`, which waits for the first load.

What the failing run records, from `recordFrames`, in order:

1. `card` with the war's sides drawn (expected),
2. **`none` with `.war-area` present and nothing in it** (the frame the spec
   exists to rule out),
3. `setup` (expected).

It passes again when the spec waits 300 ms after `visitTable`, and when it waits
3 s after a plain `goto`. So the empty frame shows only when the first take
lands within a moment of the page's first draw, while the spec's own 1-second
socket lag (`slowRowState(page, 0, { late: 1000 })`) is still delivering the
load-time messages. A settled page does not paint it.

Unclear which it is, and the next session should find out before touching either:

- **A real flicker, in a narrow window.** A player whose socket stalls just
  after the table opens, and who then takes the spoils, would see the war area
  empty for a frame. Look at how the takeover decides to draw `.war-area` when
  the war's state is cleared before the row state names the next step.
- **A spec that only proves the hand-off on a page that had not finished
  loading.** Then it should also run from a settled page (it now does so only by
  luck of timing), and the plain `goto` in it should become `visitTable`.

Either way, the spec's `goto` stays until this is settled; a comment at that
line points here. To reproduce, change that one `goto` to `visitTable` and run
`npx playwright test step_handoff.spec.ts:466` against a private server.
