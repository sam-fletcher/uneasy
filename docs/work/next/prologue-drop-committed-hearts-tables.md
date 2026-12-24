---
title: "Drop the Prologue's committed-hearts and track-done tables"
order: 104
---

**Ready (checked 2026-12-24):** the points ranking went live on 2026-12-11, and no query names either table.
Do it in one PR with [the other clean-up](notifications-drop-cadence-column.md): each is a migration that drops something, a one-way door.

The points ranking (`prologue-points-ranking`) stopped reading and writing `prologue_committed_hearts`
(migration 024, already on `main`) and `prologue_track_done`. Nothing in the code touches either any
more, but the old server is still running while a deploy rolls out and reads and writes both (it
writes `prologue_track_done` on every "done" tap), so neither could be dropped in the same migration
that retired them.

Once the points ranking is on `main` and deployed:

- add a migration that drops both tables (check with `git grep` for the names first: no query, test
  or seed may still mention them, and `db/queries` has none left);
- the sqlc bindings already have no queries for them, but `make sqlc` will remove the
  `PrologueCommittedHeart` and `PrologueTrackDone` structs from `db/gen/models.go`, so run it and
  commit the result;
- say in the PR that games parked mid-Prologue lose nothing: the committed hearts were only ever
  read to rank, and the ranking is now points.
