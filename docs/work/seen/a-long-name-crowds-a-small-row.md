---
title: "A long player name crowds a small control at 375px"
---

A control sized for a short name wraps badly or overflows with a long one.

## Sightings

- 2027-01-01 (this PR, open): the war band wraps "· under way" into a column beside a long war name, its dot on a line of its own (`war/WarBand.svelte`)
- 2027-01-01 (this PR, open): "Join <long name>" fills its chip to the edges on three lines (`war/WarJoin.svelte`'s three chips)
