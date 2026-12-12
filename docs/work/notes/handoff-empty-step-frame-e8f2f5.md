# A step's hand-over is drawn in one frame

## What changed and why

A step hands over in two socket messages: a content event takes the old panel
away and `row_state.changed` brings the next, after the server's database work.
The page applied them as they came, so it drew the half.

`frontend/src/lib/handOff.ts` now sits between the socket and
`ws-handlers.ts`. A message that would take the step on screen away is held,
with every message after it, until `row_state.changed` (or `phase.changed`)
arrives; then all are applied in order in one synchronous run, so Svelte draws
once. Chat posts, typing and presence pass straight through. After 3s with no
row state it applies them anyway. Nothing changed on the server or the wire.

**The survey.** What arrives ahead of the row state and changes the step area:

| Message | When it takes the step away | Seen before the fix |
|---|---|---|
| `scene.ended` | the turn scene on screen ends | heading over nothing, bright for a watcher |
| `plan.resolved` | that plan's card is on screen | the same, and the label turned to "The next step" and then again |
| `focus.changed`, `plan.prepared`, `asset.refreshed` | during the focus player's step 5 | the next player's preparation step (which never happens), "Checking eligibility…", and the title turning twice |
| `asset.created` (a new main character) | while the table waits on that choice | by reading the code: the form turns into a picker of one peer |

Not held: `plan.updated`, the plan, war and roll events (they patch or refetch),
`scene.started` and `plan.resolving` (they put a panel up), and the Prologue and
Shake-Up (they don't hand over by row state). That is read from the code; the
war events and `reveal.complete` were not checked in a browser, and a refetch
they set off can still land early (`next/hand-off-unguarded-refetch.md`).

The blank frame was also doing one useful thing by accident: with nothing in
it the play column collapsed, so each new step opened at the top. Holding the
old step kept its scroll position, so the Main Event now scrolls to the top
when a hand-off replaces the step (not for a conscripted main character, where
others may be mid-way through the same form).

One more thing had to change: an in-flight refetch of a resolving plan (set off
by `plan.choice_applied`, which Seek Answers, Spread Rumors and Spread
Propaganda send just before resolving) could answer "resolved" while
`plan.resolved` was held, and take the card alone. Holding a `plan.resolved`
now drops any such refetch (`supersedePlanFetch`).

The blank frame did a second thing by accident: there was always a moment with
no plan card between two plans. In one frame, a plan resolving straight after
another of the same type would have been handed the last one's panel, with its
picks and busy buttons, so PlanPanel now keys the card on the plan.

**How long the gap really is.** 2–8ms locally. With 25ms added to each database
round trip through a proxy (about production's, not measured there): scene end
0.07–0.14s, plan resolved 0.3–0.4s, turn end 0.4–0.75s, turn end that advances
the row across a ranking update with 5 players 1.7s. So in production this was
not a flicker, and the 3s cap is set from the last figure. A player's own
round trip to the server doesn't widen the gap: both messages travel the same
socket.

**The answer can overtake the socket.** The server queues the row state before
it answers the acting player, but the socket has its own writer (`hub/hub.go`,
`writePump`), so the order they arrive in isn't guaranteed. Usually the button
reads "…" until the new step is there. If the answer beats only
`row_state.changed`, the held old step shows its button live again for a few ms
(before this change the panel was already gone). End Scene refuses a second tap
with a 409; the other actions weren't checked. The e2e harness forces the usual
order, so this case is untested.

**Rejected:** the server sending one message, or the row state first. It would
change the WebSocket shape or order, and a tab left open across the deploy
would have to cope.

## How it was verified

- `frontend/tests/e2e/step_handoff.spec.ts`: records every painted frame at
  375px for the player who taps and both watchers, with the row state held back
  400ms. Red before the fix at every seat; green after, three runs in a row.
  With the hold switched off again all three hand-off cases fail. A fourth case
  covers the card per plan, with the second plan stood in for in the socket; it
  fails without the key.
- Its harness holds the acting page's POST answers back until the row state is
  through (the usual order, see above) and sends its reads 150ms late.
- `lib/handOff.test.ts`, and a supersede case in `ws-handlers.test.ts`; both
  bite (`make bite`).
- `watcher_ping_row.spec.ts`: its hand-off case now holds the row state past
  the cap, so it still exercises the Ping row's 250ms hold (it fails with
  `COPY_HOLD_MS` at 0).
- `make check-fast`, and the whole e2e suite, against this branch's own server.
- No Go changed, so no integration run.
- Not run: production, a real phone, the conscripted-main-character case in a
  browser (unit-tested only).

## Behaviour changes to look at before merging

- While the server works, players see the **old** step (the actor's button
  reading "…") instead of a blank one.
- Other players' changes that arrive in that window land with the new step.
- If the row state never comes, the screen catches up after 3s. My choice, not
  ruled on.
- #445's Ping-row hold is no longer needed for these hand-offs. It still covers
  a row state slower than 3s. Left in place.

- Anyone reading further down a step is taken to the top of the new one, as
  before.

## Open questions for the owner

- How long the old step should stay up before giving up
  (`docs/work/questions/hand-off-wait-cap.md`). It is 3s; past that you get the old blank
  frame.

## Noticed, not fixed

- A turn that advances the row can keep the table waiting 1.7s on the server:
  filed as `next/hand-off-server-wait.md`.
- By reading the code, not reproduced: refetches the hold doesn't cover, and
  the cost-of-battle gate drawing a request late. Filed as
  `next/hand-off-unguarded-refetch.md`.
- After a scene ends, the preparation step reads "Checking eligibility…" for
  one request before its rows. That is the new step loading, not this bug.
