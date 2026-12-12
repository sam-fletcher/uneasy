# Lobby join writes a log line

## What changed and why

- **A join posts `lobby.joined`.** The line reads "<name> joined the table",
  severity `SeverityDefault` (a notable player action, not trace), unanchored
  (`logRow` is nil in the lobby). The name uses `playerDisplayName`, so it
  renders in the joiner's colour.
  Why: the owner ruled on 2026-12-12 that joining a lobby is a post. A table is
  archived after 30 days with no post (PR #457), so an invited lobby that
  nobody posts in was archived by the time a friend followed its link. The join
  line keeps it alive. This answers `questions/join-keeps-a-table-alive.md`,
  which is deleted here.
- **The line is written inside the join's transaction** (`inTx`, with the held
  Manager), so a failed join posts nothing and a repeat or refused join never
  reaches it. The already-seated short-circuit and the phase gate both return
  before the write.
- **`writeSystemPost`** is `EmitSystemPost` without the broadcast; it returns the
  post. `EmitSystemPost` now calls it, behaviour unchanged. The join needs the row
  for its read marker.
- **The join is written like any post the joiner makes.** A new seat's read marker
  starts at 0. If the table had no post before the join, the join moves the
  marker to its own line (`UpdateReadMarker`, clamped and monotonic), so nothing
  is new to the joiner. If the table had posts, the marker stays at 0: the earlier
  chat and the join line both show as new. That is the owner's unread rule for
  what you write yourself (anything else unseen still shows), and it is why the
  earlier-chat question is closed.
- **`player.joined` goes out through the transaction's held manager, before the
  line,** so the roster has the joiner before their line names them.
- **Client:** `lobby.joined` maps to the `scene` mark in `CODE_MARK_OVERRIDES`.
  The `lobby` family has no mark, and `LogMark` draws nothing for an unknown
  family.
- **The facilitator creating a table posts nothing**, as asked.
- **No migration.** Old tabs get the post over the socket; an unmapped code
  draws its body plainly with no mark (the `LogMark` rule).

## How it was verified

Against this worktree's own code:

- `make check-fast`: exit 0 (Vitest 4608, Go unit, svelte-check, lint, zizmor,
  tracker check).
- `make test-integration` on a private database
  (`uneasy_claude_lobby_join_log_ab7d04_it`): every package `ok`, `handler`
  202s.
- New integration tests, `handler/lobby_join_log_integration_test.go`:
  `TestJoinLobbyWritesOneLogLine` (one line, severity, unanchored, marked name),
  `TestRepeatJoinWritesNoLogLine`, `TestRefusedJoinWritesNoLogLine`,
  `TestFailedJoinRollsBackItsLogLine` (a forced rollback after the callback
  leaves no line and no seat), `TestJoinLineIsReadForTheJoiner` in two cases: a
  fresh lobby (joiner unread 0, facilitator unread 1), and a lobby with chat
  (joiner unread 2, the chat and the join; facilitator unread 1).
- Archive: a subtest in `TestListMyTablesArchived`, "a join keeps a lobby from
  archiving": a lobby 31 days old is archived, and not after a join.
- **Each new test bites** (`make bite`, file restored after each): severity
  `Trace`, name without marks, a post on the repeat short-circuit, a post before
  the refusal, the write outside the transaction, the read marker at 0.
- Unit: `chatFeed.test.ts` checks `markForCode('lobby.joined') === 'scene'`.
- E2E against this worktree's server (port 8192, its own database). Run 1:
  `join_link`, `lobby_invite`, `player_join`, `chat`: 36 passed, and the one
  failure was the chat catch-up divider count, fixed as above. Run 2, after the
  fix: `chat`, `disclosure_rows`, `tone_coalescing`, `tones_dot`,
  `tones_raise`, `watcher_ping_row`, `start_prologue`, `resilience`: 51 passed.
- Screenshots at 375px, `/tmp`-scratch only (not committed): the facilitator's
  Chat after bob joins shows "1 new" above "bob joined the table", with the Chat
  tab's blue dot. The joiner's Chat shows the line with no divider and no dot.
  The before shots, from the pre-change commit on another port: no line, the
  empty-state "No messages yet". The Play tab's red dot is in both, so it is not
  from this change.

**Not run:** the whole e2e suite, which the brief did not ask for (it asked for
the join and lobby specs, which pass). `make pr-precheck` needs a PR number, so
it runs after the PR opens. Nothing was run against the docker dev stack, which
serves `main`.

## Behaviour changes to look at before merging

- **Lobbies now get "N new" for joins.** Every seated player sees the join as
  unread, which is intended, and the e2e divider count changed from "1 new" to
  "2 new" in `chat.spec.ts` (catch-up test), because bob's join is now a line.
- **A joiner into a table with chat sees that chat as new,** with their join
  line. Only a joiner into a table with no posts starts up to date. This is the
  owner's unread rule applied to the join; the earlier version of this branch
  marked the lobby's chat read, and that is now gone.
- **A join now fails with 500 if the line cannot be written.** A failed insert
  aborts the Postgres transaction, so the join cannot go on without it. This
  differs from `EmitSystemPost`'s best-effort rule, which is correct outside a
  transaction only (see Noticed).
- **A table with a join in its lobby is no longer archived** after 30 days.

## Open questions for the owner

1. **The mark.** `lobby.joined` wears the scene quotation marks as a stopgap; the
   mark set is owner-approved and closed, so I did not add a shape. Which mark
   (or a new one) should a join wear? See `docs/work/questions/lobby-join-mark.md`.

The earlier question, whether a joiner's earlier lobby chat stays unread, is
answered by the existing unread rule (what you write yourself is never new to
you; anything else unseen still shows), so its question file is deleted.

## Noticed, not fixed

- `EmitSystemPost` drops a failed insert with a warning and returns. Inside a
  transaction (`inTx`) the failed statement has already aborted the transaction,
  so the later statements of that transaction fail too. Callers that emit inside
  `inTx` (the plan handlers) may be turning one dropped post into a failed
  transition. Worth a look in the plan code, not in this change.
- The Play tab shows a red dot in the lobby for the facilitator, in the before
  and after shots. I did not find out what it is for.
