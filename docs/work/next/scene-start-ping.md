---
title: "A scene's start pings the players it involves"
order: 76
after: next/scene-in-play-and-chat.md
---

From the scene-prompts design board (rulings in the private decisions file, "Setting a scene" and
"Notifications"). Boards: `SP3-30` (the red dot on Chat), `SP3-31` (the push). It reuses chat pings
(`handler/mentions.go`, `post_mentions`, `ClaimDueMentions`, `claimDuePings`).

## Who is pinged, and by which post

- The ping rides on the **`scene.started` system post**, the one that already opens the scene and
  carries its situation. No new post. When a turn scene begins, that post's `mentioned_player_ids`
  is set, and a `post_mentions` row written for each, in the same transaction as the post:
  - every non-focus player who plays a peer in the scene; or,
  - if any peer present is unclaimed, every non-focus player (any of them may take it).

  Dummies and the focus player get nothing. `EmitSystemPost` takes no mentions today: add a variant
  that does, rather than a second write after it.
- In the app it then behaves as any ping: the red dot on Chat until the player reads past the post
  (the client's unread-ping check already reads `mentioned_player_ids` on any post; confirm it
  counts system posts).

## Telling it apart in the reminder

- `ClaimDueMentions` joins the author with `JOIN players au ON au.id = sp.author_id`. A system post
  has no author, so that inner join would **drop every scene ping**. Make it a `LEFT JOIN`, and
  select `sp.system_code` and `sp.scene_id`. No migration: both are columns `scene_posts` already
  has.
- `claimDuePings` puts rows with `system_code = 'scene.started'` into the player's group as a scene
  (its `scene_id`), not as an author. If several are due for one player and game, use the latest.

## The push

- Title **"Uneasy — a scene with you"**; the body is worked out at send time from `scene_peers` and
  the focus player, and never quotes the situation:
  - the player's own peers in the scene: "alice began a scene with Ser Ott" (two: "with Ser Ott
    and Dame Orr"; more: `joinNames`' "A, B and 1 other");
  - else the unclaimed peers: "alice began a scene, with Brother Aldric free to play" (two or more
    as above, "… free to play");
  - else (the free peer was claimed by someone else before the push): "alice began a scene".

  Then the same " at the table with …" tablemate tail as the other pushes.
- **Merging, one push per player and game per tick** (they share the `game-<id>` tag):
  - with a wait reminder due: the wait's title and body win, plus a suffix " · alice began a scene"
    (as `mentionSuffix` does for chat pings), and the chat ping suffix after it if there is one;
  - with chat pings and no wait: the scene's title, its body, then `mentionSuffix`'s
    " · otto mentioned you".
- A muted wait doesn't stop it, and it sends once, as a chat ping.

## Verify

Push tests in `push_notifications`' pattern: a scene begun with a claimed peer of the recipient's;
with an unclaimed peer (every non-focus player pinged; wording "free to play"); with neither (only
peer holders pinged); merged with a due wait and with a due chat ping; a dummy and the focus player
never pinged; reading past the post before it's due sends nothing. A 375px before-and-after of the
Chat tab's red dot for a pinged player (`SP3-30`), and its clearing on reading.
