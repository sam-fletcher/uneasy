# chat-server-pings-edit-391e12 — the server half of pings, Says/Does, editing

## What changed and why

The server half of three chat features the owner ruled on 2026-12-05, plus two
small extras. **Go, SQL and migrations only; nothing under `frontend/`.** The
client half is later sessions, briefed from the PR's API list.

- **Migration `070_chat_pings_edit`** (the brief said 069; main took 069 for asset news while this was in review) (down migration included): `scene_posts`
  gains `voice`, `edited_at` and `mentioned_player_ids` (on the post row, so list,
  create and the WebSocket event carry them with no wrapping); new table
  `post_mentions (post_id, player_id, created_at, announced_at)`, the reminder's
  bookkeeping. Every reader of a post is a `SELECT *` into `dbgen.ScenePost`, so
  all of them return the new columns (checked: `writePostWindow`'s four modes, the
  create and edit responses, `scene_post.created`/`.edited`, `EmitSystemPost`).
  `mentioned_player_ids` is always an array, `[]` for system posts and old rows,
  never null.
- **Voice** on `POST /posts`: `"says"`/`"does"`, only on a peer's post (400 as yourself). **Optional for now**: a peer post with no voice is accepted and stored NULL, a plain in-character post like every post before, so the deploy cannot break peer speech before the client that sends it ships. An edit that omits voice keeps the stored one. Stored as typed; the client adds quotes.
- **Mentions** `<@p:ID>` / `<@a:ID>`, resolved on create and edit by
  `handler/mentions.go`. A peer token pings whoever can speak for the peer, via a
  new shared `sceneSpeakerOf` (`handler/scenes.go`) that `validateSpeakingAs` now
  also calls, so the two cannot drift. The brief said "confirm against
  `validateSpeakingAs`": the confirmation turned up a case a bare
  `scene_peers.controller_player_id` lookup misses, **the turn-scene focus
  player's main character**, which is never a `scene_peers` row. It is spoken for
  by its owner, so a ping to it reaches them. (Test:
  `TestChatMentions_PeerPingAgreesWithWhoCanSpeak` compares the two readers for
  every kind of peer.) Status codes of `validateSpeakingAs` are unchanged.
- **Edit** `PATCH /posts/{postID}`; **rewind** `POST /read-marker/rewind`;
  **`scene_post.edited`** event; **typing** relays `speaking_as_asset_id`.
- **Ping reminders** in the existing tick (`sendDueNotifications`): one query,
  `ClaimDueMentions`, claims (stamps `announced_at`) every due, unread row for an
  account with a cadence; the tick groups by player, sends one push per player, and
  folds into the wait's push when one is due for the same player in the same tick.
  `pending_notifications`, `ComputeWaitState` and the header's marks are untouched.

## Decisions I made (the brief left them open or was stale)

- **Edit's "message" is not `kind = 'message'`: that column was dropped in
  migration 029.** A chat message is `author_id` set, `system_code IS NULL`, and no
  `plan_id`/`row_number` anchor. **A plan's narration step also posts as its author
  (anchored to the plan) and is not a chat message here**: it can't be edited (its
  words also live in the plan's `resolution_data`, so an edit would leave two
  versions) and it doesn't count as the "later message" that locks an earlier chat
  line. See Open questions.
- **Errors:** not your message / not a message / absent → **404** `"no such
  message of yours"`; yours but a later message exists → **409** `"you can only
  edit your latest message"`. A `speaking_as_asset_id` (or any unknown field) in
  the edit body → 400 `"only body and voice can be edited"`.
- **`mentioned_player_ids` after an edit is the full recomputed list**, even for a
  target who has read past the message. Only the *reminder row* is withheld from
  them ("a ping added by an edit counts only if its target hasn't read past"). The
  client decides what to show from the list plus its own marker.
- **An edit resolves peer tokens against the scene the post was written in** (`scene_id`), not the active scene. Create resolved them against the active scene and stamped it on the post, so this matches create; reading the active scene instead made a typo fix after the scene ended drop the peer ping (`TestChatEdit_PeerPingSurvivesTheSceneEnding`). A post written outside any scene has no peers to resolve, before or after an edit.
- **A cap of 30 distinct tokens per message** (`too many mentions`, 400): each
  token is a lookup, and 5,000 characters could hold ~800.
- **A destroyed peer pings nobody** (`validateSpeakingAs` refuses to speak as it).
- **An ended game sends no ping**, as the wait path never reaches one. Rows stay
  unannounced; nothing is lost if it is ever reopened.
- **A ping from before someone turned reminders on is still sent** when they do
  (cadence NULL → `announced_at` stays NULL; the row is selected once a cadence
  exists and it is due): "sent once or never" with no horizon, as briefed. An old
  unread ping arriving months late is possible; say if you'd rather cap its age.
- **Claim then send.** `announced_at` is stamped before the push goes out, so a
  failed send is not retried: same as the wait's re-bump after a failed send. The
  tick is one goroutine (`notifyTicker`, every 30 min), and the claim is also
  `FOR UPDATE SKIP LOCKED` with an `announced_at IS NULL` recheck in the UPDATE, so
  overlapping ticks cannot double-send.
- **Ping copy:** title `Uneasy — you were mentioned`; body `<authors> mentioned you
  at the table with <tablemates>` (tablemates wording shared with `reminderBody`
  through `joinNames`; authors are the pinging players' display names, at most two
  then "and N others"). Same `game-<id>` tag. Combined with a wait in the same tick:
  the wait's title and body plus ` · <authors> mentioned you`.
- **Typing payload** is `{"type":"typing.start","payload":{"speaking_as_asset_id":N}}`
  (same envelope as the draft commands); a bare `typing.start` and an unparseable
  payload still work. Relayed with no check.

## How it was verified

- `make check-fast`: passes on this branch.
- `make test-integration` on a private database (`uneasy_claude_chat_server_pings_edit_391e12`): the new tests
  in `handler/chat_pings_integration_test.go` and `handler/mentions_test.go`, and
  the whole suite, on the branch rebased onto `main` at #304: every package passes.
- **The new tests bite:** with the read filter removed from `InsertPostMentions`
  `TestChatEdit_MentionsAreRecomputed` fails; with the `NOT EXISTS` removed from
  `EditPlayerMessage` both `TestChatEdit_AuthorOnlyLatestOnly` and
  `TestChatEdit_NewPostRacingTheEditWins` fail; with the unread filter removed from
  `ClaimDueMentions` `TestPingTick_ReadBeforeDueIsNeverSent` fails. The
  "two ticks at once" test does **not** fail with `SKIP LOCKED` removed (the
  `announced_at IS NULL` recheck covers it too); it is a smoke test, not proof of
  the lock.
- `curl` traces of create, edit, 409, rewind against a private server (`UNEASY_DEV=1`,
  port 8193, own database) are in the PR's Evidence.
- **Not run:** nothing on the client; no real push to a device (the sender is a
  seam, `sendPushFunc`, that tests replace to read the exact title/body/tag); no
  e2e (no UI).

## Behaviour changes to look at before merging

- A tab still on old client code shows raw `<@p:12>` tokens until reload.
- The migration only adds nullable/defaulted columns and a table, so the old
  server keeps working while it runs. No parked-game effect.
- `validateSpeakingAs` now goes through `sceneSpeakerOf`. Same answers and status
  codes (400 not-in-scene / 403 not-yours), pinned by the existing scene tests.

## For the client sessions

- `frontend/src/lib/chatFeed.ts:632` merges the read marker with `Math.max`, so a
  rewind response must **assign** the marker, not max it. Both unread rules
  (`CountUnreadPostsByAccount`, `isUnreadPost`) are plain `id > marker`, so they
  hold with a marker that has moved back (test: `TestRewindReadMarker`).
- Rewind re-arms nothing by itself, but a still-unannounced ping on a post the player un-reads is eligible again, with its original clock (so one older than their cadence fires on the next tick). Open question below.
- `GET /posts?after=` catch-up returns no edits: a tab that missed `scene_post.edited` while disconnected keeps the old body until its window is reloaded. The client should ignore event types it doesn't know.

## Follow-up (no tracker item, by the coordinator's instruction)

Once the client that always sends `voice` is live, require it on a peer's post (a small PR of its own: `parseVoice` in `handler/mentions.go`, and `COALESCE` in `EditPlayerMessage`).

## Open questions for the owner

- Should "Unread from here" restart an un-sent ping's clock? Today a ping the player had read before it was due, then un-read, is pushed on the next tick if older than their cadence. (`docs/work/questions/rewind-fires-old-pings-at-once.md`)
- Plan narrations (`plan_id` set) are not editable and don't lock chat edits. Is
  that right, or should "your latest message" mean the last thing you posted of any
  kind?
- Should a ping older than some age (say 7 days) be dropped rather than sent when
  someone re-enables reminders?

## Noticed, not fixed

- `docs/` has no API reference to add the routes to; the handler doc comments and
  the PR body are the only description.
- `handler/plan_make_war_integration_test.go` and
  `handler/push_notifications_integration_test.go` are not gofmt-clean on `main`.
