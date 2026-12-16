---
title: "A spoils take that lands while the table is still loading paints one empty war frame"
order: 338
---

Found while moving the specs from #505 and #506 onto `visitTable`. The spec
`step_handoff.spec.ts` "two claimants taking their spoils inside one socket lag"
passed with a plain `page.goto`, and failed every time (3 of 3, alone) with a
helper that waited only for "Loading…" to go. It passes again, 3 of 3, now that
`visitTable` also waits until none of the page's `/api` reads is in flight, so
the spec stays on `visitTable`.

What the failing run recorded, from `recordFrames`, in order:

1. `card` with the war's sides drawn (expected),
2. **`none` with `.war-area` present and nothing in it** (the frame the spec
   exists to rule out),
3. `setup` (expected).

It also passed with a 300 ms pause after the early-returning helper, so the
empty frame shows only when the first take lands while the table's own reads
(the game, the plans, the war) are still being answered, with the spec's
socket lag (`slowRowState(page, 0, { late: 1000 })`) still delivering the
load-time messages. A settled page does not paint it.

So the spec was right to look for it and the fix of #506 holds for a settled
page; what is open is the narrow window. It is a flicker a player could see if
they tap Take within a moment of opening the table on a slow connection. Look at
how the takeover decides to draw `.war-area` when the war's state is cleared
before the row state names the next step. To reproduce, make `tableDrawn` (`frontend/tests/e2e/helpers.ts`) skip its
third step (the wait for no read in flight) and run `npx playwright test
step_handoff.spec.ts -g "two claimants taking"` against a private server.
