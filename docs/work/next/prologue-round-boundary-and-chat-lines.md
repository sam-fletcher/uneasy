---
title: "Chat lines: a boundary between Prologue rounds, \"no other asset\", and the joiner's shape"
order: 347
---

Three small rulings of 2026-12-24, all in the chat feed:

- **"Round 2" and "Round 3" boundaries** (DECISIONS, "Points replace ANY: the screens"): a boundary post, which the feed
  already draws as `FeedDivider kind="row"`, as each round opens, always. The round-end reveal loses its "Round 1 is
  over." and stays unposted when no peer was gained. `emitPrologueRoundEnd` and `prologueRoundEndedBody`,
  `handler/prologue_peer_track.go`. The reveal comes first, then the boundary, both inside the claim's transaction.
  "Prologue begins" already opens round 1; round 3's end keeps its reveal and gets no boundary of its own.
- **"alice gained no other asset, and 16 on every track"**, the same words for one slot or two, points summed (same
  block, Q3): `prologueSlotAnyBody`, `handler/system_posts.go`.
- **The join line's mark** (DECISIONS, Visual language: why, "Log marks"): the joiner's `PlayerShape` in their colour, for
  `lobby.joined`, which `markForCode` (`lib/chatFeed.ts`) sends to the scene marks today. Update
  `docs/style/components/log-marks.md`.

Lines already in a game's chat keep their old words.
