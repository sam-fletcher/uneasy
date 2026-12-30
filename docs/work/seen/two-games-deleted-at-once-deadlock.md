---
title: "Two games deleted at once can deadlock"
---

The dev-only `POST /api/dev/delete-game` can lose a Postgres deadlock to another delete running beside it, and answers
500. Which rows the two contend for has not been looked into.

## Sightings

- 2026-12-30 (this PR, open): the full browser run's cleanup left one game behind (SQLSTATE 40P01); the run passed
