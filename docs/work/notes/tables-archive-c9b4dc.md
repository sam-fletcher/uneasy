# Archived tables on the profile

## What changed and why
The 2026-12-12 ruling on dead tables, as revised the same day: a table with no move or chat post in 30 days is
listed in an **Archived** group of its own on the profile, after Finished and shut until opened. Its row keeps the
table's title.

- `ListGamesByIDs` became `ListGamesWithActivity` (`db/queries/games.sql`): the same game rows, plus
  `last_active_at` and `archived`. The table list already ran it, so there is no new round trip, and it is the one
  definition of "archived" for the push path to call (`next/notifications-skip-archived.md`). A SQL view or
  function would have needed a migration.
- The 30 days is `model.ArchiveAfterDays`.
- `GET /api/accounts/me/tables` adds `archived`. The client compares no dates. `last_active_at` is not sent.
- On the client `isYourMove` (`lib/tableGroups.ts`) excludes archived tables, and the row's clocks and bell
  follow it. The waiting list is still sent, so nothing about who the game waits on changes.
- `ArchivedTables.svelte` is the house disclosure row (`tapRow.css`) in the group headings' type, which moved to
  `groupHeading.css` so the two kinds of heading share it.

Dropped after review: a combined FINISHED / ARCHIVED group with *Inactive since 3 Nov* in place of the title. The
owner preferred a separate, hidden group and the title kept.

Choices nobody has ruled on:
- **The closed row reads "Archived · 1"**, in the headings' small capitals.
- **Order in the group:** the server's, most recently joined first.

## How it was verified
- `make check-fast`; `make test-integration` on a private database.
- Integration tests (31 and 29 days, a lobby with no posts, an ended game, un-archiving by chat and by log line),
  unit tests for the group, the rows and the shut and open states, and an e2e test that opens the group and
  refetches the list. Checked that they fail with the ended guard, the latest-post ordering, the created-date
  fallback, the client's archived test, the shut start and the group's survival over a refetch each broken.
- e2e against this worktree's server: `profile_tables`, `profile_push_state`, `passkeys`, `join_link`,
  `page_cache`. The rest of the e2e suite did not run.
- 375px screenshots before, and after with the group shut and open, on the same three seeded tables backdated by
  SQL.
- `EXPLAIN` on a 100,000-post feed with our tables' posts the oldest: the latest post is an index scan on
  `scene_posts_game_id`, one row per game. On a database holding only a few games the planner may walk the
  primary key backwards instead; in the 3-game run it skipped one or two rows.

## Behaviour changes to look at before merging
- An archived table is hidden until the group is opened, its unread dot with it. A new chat post would un-archive
  it, so anything unread there is at least 30 days old.
- An archived table loses its bell along with its clocks.
- An open tab from the old build ignores the new field and keeps the old grouping until it reloads.
- On the first deploy, every table already idle for 30 days moves to the Archived group at once.
- A tap during a refetch can't shut the group: the page keeps one component for the group while the list is
  replaced. It does close if a refetch finds nothing archived, and on every new visit.

## Open questions for the owner
- `docs/work/questions/join-keeps-a-table-alive.md`: joining a lobby posts nothing, so someone who joins an old,
  silent lobby finds it listed as archived.

## Noticed, not fixed
- Joining a table changes the board (a seat and a main character) and posts nothing to the action log, against
  the every-change-posts rule the archive date relies on.
- `next/notifications-merge-and-wording.md` still points at `next/tables-archive.md`, which this branch deletes.
  Left alone: that file belongs to the session building it.
