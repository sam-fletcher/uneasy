---
title: "Passing a plan's step on: the grey copy shows the old step, as the next player, for a beat"
order: 345
---

A move's frame brings the row state (who is waited on) and only the plan's id; the page then reads the plan. So for one
round trip (about 0.4s in production) a watcher's copy is drawn from the new row state and the old plan. Seen at 375px
on Spread Rumors, on `main` and with the own-move motion: the victim taps Agree, their buttons become "Asking ned to
give up ned's artifact" (the preparer's view of the step just answered), the heading reads "Choose the options", and
only then do the next step and its name arrive. With the motion, the page dims on that in-between screen, and it is
what fades out as the next step settles in.

This is the gap [ADR-010](../../decisions/adr-010-one-message-per-move.md)'s "likely next step", one read of the
step, would close. A narrower fix, not tried: hold such a frame until the plan it names has been read, as `readAhead`
(`lib/handOff.ts`) does for a war.
