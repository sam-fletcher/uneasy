---
title: "The page handles a case the server now refuses"
---

A branch in the frontend waits for an answer the server no longer gives, so it reads as live behaviour and no test can
reach it.

## Sightings

- 2026-12-30 (this PR, open): the table page sends a viewer with no seat to Profile, but their read of the table is refused first, so they see its error instead
