---
title: "Pin the views that read again after a reconnect only because something else makes them"
order: 341
---

A view that fetches state for itself and refreshes it on live events misses what happened while the socket
was away (`docs/decisions/recurring-bug-shapes.md`, "A view that holds state it fetched for itself…").
The sweep in the PR that fixed the Shake-Up screen, the ending vote and the delay vote's reveal found two
that are right today for a reason nothing pins down. A spec that cuts the socket for real
(`frontend/tests/e2e/helpers/sockets.ts`) and makes the move over the API showed each already current, so a
listener was not added; either could stop being current with an unrelated change:

- **`ProposeDuelPanel`** (a bout declared or resolved while away). Its duel state is read on mount, on
  five `duel.*` events and in an effect on `duelRes.phase`, which re-runs on a resync only because the page
  reassigns the plan and `parseResolutionData` makes a new object. If that effect is ever keyed on the
  phase's value, a bout declared in the same phase is missed.
- **`MainEventView`'s wars** (a war declared or joined while away). Read on mount, on `WAR_EVENTS` and when
  `game.current_row` changes, and the row guard skips a reconnect that finds the row where it was. A
  declared war with its delay vote closed was still found, so something else read them (the view being
  rebuilt, or the page's own wars read-ahead); find out which, and a war joined while the sheet is open
  may be the case that is missed.

Done when each has a spec that is red without whatever makes it current, or a `TABLE_RESYNCED` listener
that is, with the one-line reason in a comment.
