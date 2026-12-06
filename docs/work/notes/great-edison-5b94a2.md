# great-edison-5b94a2 — an edit made while a player was offline now reaches them on reconnect

## What changed and why

A chat edit is announced by one WebSocket event (`scene_post.edited`). A tab that was
disconnected when it was sent never got it, and the reconnect catch-up
(`reconnectResync`) only asked for posts *newer than the newest one loaded*. The edited post
was already in the window, so the old words stayed up until a full reload. Flagged in
`chat-editing-client-81ec80` and `chat-pings-says-does-client-72f3dd`; the phones this is
played on drop their connection often.

**The design (settled here; the two options in the brief were "client sends a sync time" and
"client sends its id range". It is both):**

- `GET /posts?after=N&edited_since=<T>&edited_from=<id>` also returns `edited_posts`: the posts
  with `id` in `[edited_from, N]` and `edited_at > T - 10s`, in the same envelope, plus
  `edited_has_more` (true when more than `catchUpCap` = 500 came back; the client then
  re-windows exactly as for too many new posts). `edited_from` is the oldest id the client holds,
  `N` the newest, so a long-ago edit outside its window is never sent, and posts after `N`
  arrive in `posts` already carrying their edits.
- `T` is the **server's** clock. The default and `after` modes now add `server_time` to the
  envelope (`SELECT clock_timestamp()` on the database, the same clock that stamps `edited_at`,
  read *before* the posts are queried). The client keeps it as `ctx.syncedAt` and sends it back
  verbatim; it never compares it with its own clock, so a phone with a wrong clock cannot hide
  an edit.
- **An edit during the request.** The clock is read before the posts, so an edit that lands
  in between is in this response *and* returned again next time (harmless). The subtle one:
  `edited_at = now()` is the edit's *transaction start*, so an edit that began just before a
  `server_time` but committed after that list was read carries a time earlier than it. A 10 s
  overlap (`editedOverlapSeconds`) makes the next catch-up find it anyway. The cost is a post
  occasionally coming back twice.
- **Additive.** An old tab sends no `edited_since`, gets no `edited_posts`, and ignores
  `server_time`. A new tab against an old server gets neither field back: `syncedAt` stays,
  `edited_posts` is `undefined`, and it behaves as before. A window with no known sync time
  (a cached snapshot from before this, or an old server) asks "since 1970", i.e. every edit
  among the posts it holds, which is a handful at most.
- **Two at once.** The client applies an incoming copy only if it is a *later edit*
  (`isNewerCopy`: `edited_at` later than the held copy's; a never-edited copy is never newer;
  equal is the same edit). The merge runs after the `await`, against the window as it is then,
  so a live `scene_post.edited` that lands while the request is out is not overwritten by the
  older copy the server read first. The same guard is in `loadInitialWindow` (a live edit
  arriving during the first/re-window fetch), which had the same shape.
- **`syncedAt`** rides in the page-cache snapshot (`chatSyncedAt`), so a window restored from
  the cache asks for edits since *its* last fetch, not since ever. Only a fetch from "now"
  moves it (initial window, `reconnectResync`, Return to now). Older-page fetches and live
  events do not: neither proves nothing was missed.
- **Hidden information: there is nothing new to gate.** `ListGamePosts` has no per-post
  visibility: any member of the game reads the whole feed, and the edit's live event goes to
  every connection on the table. The new query is scoped to the same `game_id` behind the same
  `parseGamePlayer`, and an edit can only exist on a chat message (`system_code`, `plan_id`
  and `row_number` all NULL), never on a system post or plan narration. The integration test
  checks a non-member gets the same refusal with or without the new parameters. Nothing private
  (a secret's text) is in a chat post, and this adds no route that returns anything the list
  does not.
- History mode still does nothing, as before.

Files: `db/queries/posts.sql` (+ generated), `handler/posts.go`, `frontend/src/lib/chatFeed.ts`,
`api/chat.ts`, `api/types.ts`, `pageCache.ts`, `routes/table/[id]/+page.svelte`.

## How it was verified

All against this worktree's own code, on a private database (`uneasy_claude_great_edison_5b94a2`),
servers on :8191 (before) and :8192 (after).

- `make check-fast`: passed on the final tree. (Its first run failed `gocognit` on `ListGamePosts`; the catch-up branch is now its own function, `writeCatchUp`.)
- `make test-integration` on the private database: passed, whole suite, on the final tree.
- Integration (`handler/posts_edit_catchup_integration_test.go`): an edit made between two
  catch-ups is returned by the second and an unedited post is not; a catch-up from a time well
  after it returns nothing; the window is the client's (an edit below `edited_from` or above
  `after` is not in `edited_posts`); an edit from long before `T` is not re-sent, one just
  inside the overlap is; a catch-up that doesn't ask gets the old envelope plus `server_time`
  and no `edited_posts`; a non-member and malformed parameters are refused; more than 500 edits
  set `edited_has_more`. **Shown failing without the fix** (the handler made to ignore
  `edited_since`): five of the six fail; the sixth (additive envelope) passes by design.
- Vitest (`chatFeed.test.ts`): the request carries `editedSince`/`editedFrom`; the new words
  replace the old one and an unedited neighbour is the same object; a live edit that lands
  during the request wins over the older response; the later edit wins and a post not held is
  ignored; `edited_has_more` re-windows; an old server's missing `server_time` keeps the last
  one; the initial load records the clock and keeps a newer live copy.
- e2e (`connection_notice.spec.ts`, "…cut off while a message was edited…", 375px): alice posts,
  bob sees it, bob's socket is cut, alice edits, bob still shows the old words with no socket
  open, the connection returns, bob sees the new words with "(edited)". **Shown failing without
  the fix**: run against a server whose client sends only `after`, it fails on the new-words
  assertion (the earlier assertions pass, so it fails for the right reason). Passes on the fix,
  5/5 repeats. All of `connection_notice` and `chat` pass on a server built from the final code
  (`page_cache` and `resilience` passed on the build just before the `writeCatchUp` refactor).
- 375px screenshots of bob's chat after reconnecting, before and after, are in the PR.
- Not run: a real phone's connection loss; Safari/Firefox.

## Behaviour changes to look at before merging

- A reconnecting player now sees edits made while away, on the same line, with "(edited)".
- The post list gains `server_time` (default and `after` modes) and, only when asked,
  `edited_posts` / `edited_has_more`. One extra `SELECT clock_timestamp()` per initial or
  catch-up fetch.

## Open questions for the owner

None.

## Noticed, not fixed

- The server still echoes `typing.update` to the typist (out of scope, named in the brief).
- "Return to now" drops an open edit: it re-fetches the window and the edit field goes with
  it (out of scope, named in the brief).
- An older-page fetch (`fetchOlderPage`) in flight across a reconnect can merge a page read
  before an edit after the catch-up has applied it: `mergePrepend` keeps the held copy, so the
  edit is not lost. The reverse (a page fresher than the held copy) is not adopted. A very narrow
  window; not widened here.
- `replacePost` (the live event) does not compare `edited_at`: it trusts the socket's order.
  That holds today (one socket, in order), but would not if events could arrive out of order.
