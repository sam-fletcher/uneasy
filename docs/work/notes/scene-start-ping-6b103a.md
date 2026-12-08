# Scene start ping (`claude/scene-start-ping-6b103a`)

Item: `next/scene-start-ping.md` (deleted by this PR). Third of the scene-prompts board's build items.

## What changed and why

When a **turn** scene begins, the players it involves are pinged, as a chat ping: a red dot on Chat
until they read past the post, and one push at their own cadence. The owner's reason (2026-12-07): those
players aren't blocking the game, but in a sense they are.

- **The ping rides the `scene.started` post.** `EmitSystemPostPinging` (`handler/posts.go`) is
  `EmitSystemPost` plus `mentioned_player_ids` and the `post_mentions` rows, written in one transaction
  with the post (the same shape as the chat composer's `CreatePost`). `CreateSystemPost` gained a
  `mentioned_player_ids` argument (`COALESCE(…, '{}')`, so every other caller is unchanged). A failed
  write drops the post and its pings with a warning, as `EmitSystemPost` always has; it never rolls the
  scene back (the scene committed earlier).
- **Who** (`sceneStartRecipients`, `handler/scenes.go`): every non-focus player who plays a present peer;
  or, if any present peer is unclaimed, every non-focus player. Dummies need no case: a dummy is a
  ranking slot with a NULL `player_id` (migration 004), never a `players` row.
- **A plan's own scene pings no one.** `plan_scenes.go` is unchanged; it still uses `EmitSystemPost`.
- **The reminder.** `ClaimDueMentions` now `LEFT JOIN`s the author (a system post has none, so the inner
  join dropped every scene ping) and returns `system_code` and `scene_id`. No migration.
  `claimDuePings` puts `scene.started` rows into the group as `sceneID` (the latest), never into
  `authors`; other authorless rows are skipped, so no empty name reaches a push.
- **The push** (`sceneBody`, `sceneNames`, `pingTitleAndBody`, `waitBodyWithPings`,
  `handler/push_notifications.go`): "Uneasy — a scene with you"; the body is worked out at send time from
  `scene_peers` and the focus player and never quotes the situation: own peers ("alice began a scene
  with Ser Ott"), else the free ones (", with Brother Aldric free to play"), else "alice began a scene",
  then the usual "at the table with …" tail. With a due wait: the wait's title and body, then
  " · alice began a scene", then the chat-ping suffix. With chat pings and no wait: the scene's title and
  body, then " · otto mentioned you". A muted wait doesn't stop it.
- **A scene that can't be named** (review fix): if the scene or its focus player can't be read, the push
  keeps the scene title with "A scene began", never the chat ping's copy with an empty name; the focus
  name is read from the player row, not the roster; and `claimDuePings` makes a group only for a row that
  has a scene or an author. `ListScenePeers` is now ordered by asset id.
- **Client:** no code change. `hasUnreadMention` already counts it: the post is a system post at
  `SEVERITY.IMPORTANT` (75 ≥ the 50 floor in `isUnreadPost`), and both the feed fetch and the WebSocket
  broadcast send the whole post row. Proved by a Go test on both paths, a unit test in
  `chatFeed.test.ts`, and the screenshots in the PR.
- Also: deleted `questions/table-talk-name-size.md`. The owner answered it on 2026-12-07: 12px, as
  already built. The coordinator has recorded it privately; no code change.

## How it was verified

Against this branch's own code:

- `make check-fast`: green (Go lint and unit, svelte-check, Vitest 3896).
- `make test-integration`, on a private database (not `uneasy_test`): see the PR for the final line.
  New file `handler/scene_start_ping_integration_test.go`: who is pinged (claimed peer, unclaimed peer,
  no peers, focus player's own peer, the feed fetch carrying the mention, a plan scene pinging no one);
  the push wording for each of the three cases; a due wait (and wait plus chat ping), a chat ping with no
  wait, the latest of several scenes, a muted wait, read-before-due sending nothing, and a double tap on
  Begin Scene making one post and one reminder row. `TestSceneBody` unit-tests the wording.
- Bite checks: with `LEFT JOIN` put back to `JOIN`, nine of the new tests fail; with the old
  `push_notifications.go` put back, the unreadable-scene and authorless-post tests fail.
- 375px screenshots (own server, private database, separate browser contexts per player): bo (pinged)
  Chat dot red, cy (not pinged) blue, the Chat tab open, and bo's dot gone after reading. The "before"
  is the same scene with the mention cleared, i.e. the old post: a blue dot.

Did **not** run: Playwright e2e (nothing in an existing spec touches this); a real push to a device
(the sender is captured, as the chat-ping tests do).

## Behaviour changes to look at before merging

- Scenes begun **before** the deploy have no `post_mentions` and ping no one. The client is unchanged
  and already counts a system post's `mentioned_player_ids`, so a tab left open on old code shows the red dot
  as it stands. The query change is read-only; no migration.
- The Chat dot for a pinged player is red from the moment the scene starts, including a player who is
  mid-game in another tab.
- An unclaimed peer pings every non-focus player, so a scene with one free peer in a 5-player game is
  four pings. That is the ruling.

## Open questions for the owner

None.

## Noticed, not fixed

Nothing new.
