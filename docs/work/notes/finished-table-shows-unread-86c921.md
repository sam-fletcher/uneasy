# finished-table-shows-unread — hand-over note

Branch `claude/finished-table-shows-unread-86c921`. Built from
`docs/work/next/finished-table-shows-unread.md` (deleted).

## What changed and why

A finished table's row on the profile used to hide its unread chat: the row
set `unread` to 0 whenever the phase was `ended`, so a post made after the
game ended (a debrief, say) left no blue dot and no "N unread". The owner ruled
otherwise (design round 19, `R19-40-A`): the dot means "new since you looked"
wherever the row sits, exactly as on a live table. The Finished heading already
keeps these rows below every table that wants a move, so the dot doesn't
compete with them.

- `frontend/src/lib/components/profile/TableRow.svelte`: `unread` is now
  `t.unread_count` whatever the phase, with a comment giving the reason.
- The other `ended` use in that file (`waited = !ended && …`, which hides the
  clock on a finished row) is unchanged: it hides the clock, not the dot or the
  count, and a finished row still waits on no one. The bell already returns
  null for `ended` in `lib/tableBell.ts`, also unchanged.
- `TableRow.test.ts`: the "says nothing about unread chat on a finished table"
  test is now "shows the blue dot and "N unread" on a finished table, and still
  says Game over".
- `frontend/tests/e2e/profile_tables.spec.ts`: the unread test now has bob post
  in the finished game as well, and asserts the finished row reads "2 unread"
  and "Game over". The old spec did not assert the finished row had no count,
  so this is added coverage rather than a flipped assertion.

Nothing outside the frontend changed. The server already sent `unread_count`
for finished tables.

## How it was verified

Against this worktree's own code, on the private database
`uneasy_claude_finished_table_shows_unread_86c921` (kept until the PR is merged,
in case review sends it back):

- `make check-fast`: passes (Go unit, svelte-check 0 errors, Vitest 3054 tests,
  guard hook tests, tracker check).
- Proved the new unit test bites: with the old `ended ? 0 : …` line restored,
  `TableRow.test.ts` fails on the finished-row test; restored, all 17 pass.
- `make test-integration` on the private database: passes.
- e2e `frontend/tests/e2e/profile_tables.spec.ts` on a private server
  (`E2E_BASE_URL` pointed at the worktree build): 7 of 7 pass. Not run against
  `:8090`. The finished-row assertion added to the unread test was not run
  against the old code, but the unit test above shows the old markup hides it.
- 375px viewpoints on alice's profile, before (a build with the old line) and
  after (this branch), same database, same kind of seeded games:

  | Row | Before | After |
  |---|---|---|
  | Live table, bob posted, alice not opened | blue dot, "2 unread" | unchanged |
  | Finished table, bob posted, alice not opened | no dot, no count | blue dot, "2 unread", still "Game over" |
  | Finished table after alice opens its chat | no dot | no dot (count cleared) |

  Screenshots are outside the repo in the session's scratchpad (`shots/`).

**Not run:** a real finished game. There is no dev-API route to end a game
(the e2e spec says so), so "finished" is the real list response with its
`phase` rewritten to `ended` on the way to the page, as the spec does. The
unread count is the server's own. The Evidence in the PR says the same.

## Behaviour changes to look at before merging

- A finished table's row now shows the blue dot and "N unread" when chat is
  unread. Nothing else on the row changes: it still reads "Game over", shows no
  clock and no bell.
- Client-only. An open profile tab picks the change up on reload.

## Open questions for the owner

None.

## Noticed, not fixed

- Port 8192 was already held by another session's server when I started, so I
  used 8194 and 8195 for my own servers and stopped both. Left 8192 alone.
