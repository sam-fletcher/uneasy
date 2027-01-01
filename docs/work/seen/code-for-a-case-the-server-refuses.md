---
title: "The page handles a case the server now refuses"
---

A branch in the frontend waits for an answer the server no longer gives, so it reads as live behaviour and no test can
reach it.

## Sightings

- 2026-12-30 (this PR, open): the table page sends a viewer with no seat to Profile, but their read of the table is refused first, so they see its error instead
- 2027-01-01 (this PR, open): spoils can now only be open in one war, so `choosesElsewhere` (`lib/war/warGate.ts`), the `keepsPlace` it feeds through `lib/sync/handOff.ts`, and the gap between two war panels (`.war-area + .war-area`, `MainEventView.svelte`) serve only a game already in that state before the rule; none exists (no war in production)
