# Motion: the chip clock, the who-line and the title

Branch `claude/motion-chips-who-line-28c881`. Builds the item `motion-chips-who-line` (Motion board,
2026-12-11). Client only: no server, API or stored-state change.

## What changed and why

- **The chips' clock moves** (`table/ChipClock.svelte`, `lib/motion/chipClock.ts`). It has a window of its
  own at the chip's right end, so it never crosses the name, and the chip's width eases so the neighbours
  move only as it does. Your own chip bounces three times.
- **The who-line, the step label and the title turn over** (`shared/LedgerTurn.svelte`,
  `lib/motion/turn.ts`), 300 ms after a clock moves.
- **Still or watched** (`lib/motion/watchGate.ts`). The page tells the gate why it re-reads the table:
  `loadGameState('live')` for a phase change, `catch-up` (the default) for everything else. A catch-up
  closes the gate until the API has gone quiet, not just until the page's own read lands, because the
  Prologue, Shake-Up and war views read more after it (`apiIdle()` in `lib/api/client.ts`). A hidden tab is
  closed, and stays so for 500 ms after it returns, for events a locked phone delivers late.

Two things the capture runs turned up, both handled:

- A row advancing is two messages (`row.advanced`, then the row state that moves the clock), about 50 ms
  apart. The title turned on the first, before the clock, and then again. A line now waits 100 ms for the
  rest of a change before deciding when to turn (`GATHER_MS`).
- With production-like latency (~400 ms a request) a phase change showed the half-read page: the clock left
  and came back, and the title turned through "Main Event" and "Row 1". The chips and lines now hold what
  they show until that read and the views' own have landed, then change once.

## How it was verified

- `make check-fast`, and the full e2e suite against this worktree's server (417 passed).
- `make test-integration` was not run: no Go file changed. CI runs it on the PR.
- New tests in `lib/motion/` (the gate, the turn, the clock), `ws-handlers.test.ts` (a phase change is a
  live read) and `client.test.ts` (`apiIdle`). `make bite` showed the gate, live-read, hold and turn
  tests failing without their code.
- The heading's rendered text was compared with `main`'s for every variant: identical.
- Three players in separate browser contexts at 375 px against this worktree's server: a Prologue round,
  a roll going from "Aid or interfere" to "The roll", the move passing, both phase
  changes (also with 400 ms added to every request), reduced motion, and first load, reload, client-side return, reconnect and hidden-then-shown (nothing moved in any; a live
  change right afterwards did).
- Hidden-then-shown was a stand-in: headless pages are always visible, so the test overrode
  `document.visibilityState`. No real phone was locked and unlocked.
- Not tried: Safari, and a real phone.

## Behaviour changes to look at before merging

- At a phase change the clocks and title now wait for the new phase to load (under a second), where they
  used to snap through the half-read states.
- At lobby → Prologue the new heading arrives (still, with its view) a moment before the clocks and title
  change, because it is part of the new view's content and isn't held.
- Under reduced motion the words still wait 300 ms after the clock: the ruling's order is not a movement.
- A title or who-line now changes about 100 ms after the event even when no clock moves.

## Open questions for the owner

None new.

## Noticed, not fixed

- The player row's edge fade is recalculated when the row is resized or a player joins, not when a chip
  widens. This was so before the clock eased; it only shows on a row that overflows.
- The "Ping me when it's my move" row still appears and goes in one frame when the wait changes hands,
  and moves the step heading under it by its own height. This was so before; the item covers the chips,
  the heading's words and the title only.
- When a scene ends and the preparing step takes its place, a watcher sometimes sees that row drop out
  for one frame and come back, so the heading under it jumps and returns. `main` does the same: with
  every painted frame sampled over six hand-offs, two watchers each, `main` showed it in 4 of 12 views
  and this branch in 3 of 12.
