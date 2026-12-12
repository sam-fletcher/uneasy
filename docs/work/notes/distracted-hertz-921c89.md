# The "Ping me" row no longer blinks at a hand-off

## What changed and why

A watcher's "Ping me when it's my move" row vanished for one frame when one
step handed over to the next, and the who-line and heading jumped up with it.

The suspect was the MutationObserver reading the page between an unmount and a
mount. It reads the page correctly: the hand-off itself is two socket messages
(`scene.ended` or `plan.resolved`, then `row_state.changed`), and a frame can
paint between them with no panel at all. Measured on one machine, 1–4 ms apart
at scene end and 8 ms at a plan resolving; the server's database work sets the
gap, so it can span several frames.

- `copyPresence` reports a copy the moment it arrives, and `held` for
  `COPY_HOLD_MS` (250 ms) after the last one leaves.
- A `held` copy keeps the row only while the viewer is still a watcher. When the
  heading says "Your move", the row leaves in that frame, so it is never drawn
  over the viewer's own screen.

Rejected: waiting one frame before hiding (the gap is not bounded by a frame,
and alone it would paint the row over the actor's own screen); waiting for the
next `row_state.changed` (ties the row to which message a route happens to send
first).

## How it was verified

- `watcher_ping_row.spec.ts`, new case: holds `row_state.changed` back 100 ms
  and reads every painted frame, at scene → preparing and at a plan resolving.
  Red before the fix (6 frames without the row). It tells the viewer's own
  screen by the live setup form: #444's who-line turn keeps the old words, "Your
  move" among them, in the page while it turns.
- `pingMe.test.ts` covers the hold. `make bite` on both halves: each fails its
  tests when removed.
- Without the slowed socket, 105 sampled views (five runs) across scene starts,
  scene ends, passes of focus and a plan's resolution had no watcher frame
  without the row (before rebasing onto #444).
- `make check-fast` and the ping-row, copy, scene, roll-footer and Shake-Up
  specs against this branch's own server, after rebasing onto #444.
  `make test-integration` on a private database before the rebase (#444 has no
  Go or SQL).
- Not run: the rest of the e2e suite; a real phone; production's own message gap.

## Behaviour changes to look at before merging

- When a copy leaves and the move does not become the viewer's (the game ending
  is the case I can name), the row now goes 250 ms later instead of at once.
- A hand-off gap longer than 250 ms would still blink the row.

## Open questions for the owner

None.

## Noticed, not fixed

The whole step area is still blank for that frame, for every viewer:
`docs/work/next/handoff-empty-step-frame.md`.
