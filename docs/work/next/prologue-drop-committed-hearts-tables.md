---
title: "Drop the Prologue's committed-hearts and track-done tables, in a migration after the points ranking deploys"
order: 104
---

The points ranking (`prologue-points-ranking`) stopped reading and writing `prologue_committed_hearts`
(migration 024, already on `main`) and `prologue_track_done`. Nothing in the code touches either any
more, but the old server is still running while a deploy rolls out and reads the first, so neither
could be dropped in the same migration that retired them.

Once the points ranking is on `main` and deployed:

- add a migration that drops both tables (check with `git grep` for the names first: no query, test
  or seed may still mention them, and `db/queries` has none left);
- the sqlc bindings in `db/gen` already have no queries for them, so `make sqlc` changes nothing
  there;
- say in the PR that games parked mid-Prologue lose nothing: the committed hearts were only ever
  read to rank, and the ranking is now points.
