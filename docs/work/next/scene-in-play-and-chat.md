---
title: "The started scene: a sentence of cards, a chat title card, claiming in chat, the record line"
order: 75
after: next/scene-setup-ideas.md
---

Built from the scene-prompts design board (private canvas "Uneasy · Scene prompts"; rulings in the
private decisions file, "Setting a scene: prompts and suggestions"). Boards: `SP4-10`, `SP4-11`
(Play), `SP2-20` (chat), `SP4-20`, `SP4-21` (claiming), `SP3-11`, `SP3-12`, `SP4-30` (ending and the
record), `SP2-22` (a finished scene folded). Needs `scenes.situation` and the `situation` in the
`scene.started` post's `system_data` (`scene-setup-ideas.md`).

## Play (`SceneDetailsPanel.svelte`)

- **A sentence, centred:** *Days later* (20px, deep gold, italic: the time chip's label, with
  "Meanwhile" for Simultaneous, or the typed time note as written); **AT**; the place's asset card
  (a custom location has no card: its name in the same centred style); **WITH**; the asset cards of
  those present, the focus player's main character first; **ALICE SETS THE SCENE** (the name in its
  player colour); the situation, centred, at most 320px wide. AT, WITH and the setter's line use the
  12px small-capitals sub-heading style. The Prompt group, the "Focus:" line and the second naming
  of the place go. A scene with no situation (older ones) omits that line, and its old prompt is
  not shown here.
- **Cards say who plays them:** "Played by …", or **"Not claimed in chat yet"** for a peer nobody
  plays. **Play's Take over button goes.**

## Claiming in chat

- The speaker list gains a part headed **Claim and speak as**, listing the scene's unclaimed peers
  (not shown to the focus player, who can't claim). Picking one calls the existing claim endpoint at
  once and switches the box to speak as them. No unclaim. If another player got there first, the
  server's refusal shows as a plain line ("Someone else just claimed them.") and the box stays as it
  was.
- **`ClaimScenePeer` posts a new system post**, which it doesn't today: `system_code`
  `scene.peer_claimed`, severity `SeverityDefault` (a player's notable action; shown with "Hide
  edits" on), `scene_id` set to the scene, `system_data` `{scene_id, peer_asset_id, player_id}`,
  body "bob now plays *Brother Aldric*" built with `playerMark` and the asset-name convention the
  log already uses. Its log mark is the `scene` family (the quotation marks): map the code in the
  client's family lookup.

## Chat's scene header (`ChatPanel.svelte`, `chatFeed.ts`)

- **A title card:** the time over the place (`SP2-20`), then the situation from the `scene.started`
  post's `system_data.situation` as the scene's first words (no speaker), then "With *…* and *…*",
  then the posts. The situation is drawn **only here**, from that one post; there is no separate
  post for it, so nothing draws it twice.
- **Old scenes** (no `situation` in their `system_data`) get the same title card with no opening;
  if they have a `prompt`, it stays where it is drawn today.

## Ending a scene

- Above End Scene, under the sub-heading **For the Public Record**, a field "What happened, in a
  line?" (a single-line-height textarea that wraps, at most **90 characters**, `CharCounter`). End
  Scene stays disabled until it has text.
- **`POST /end-scene` takes `record_line`**, required and capped server-side (400 otherwise). For a
  turn scene it replaces today's automatic entry: the `scene_entries` body is `"Scene: " +
  record_line`, keeping the prefix `sceneSummary` (`recordLines.ts`) keys on, so new and old
  entries read alike with no migration. Not wrapped in the log's quotes. The `scene.ended` system
  post's `system_data` gains `record_line`. Plan scenes, which end when their plan resolves, keep
  the automatic entry.
- **The Public Record shows a scene line on up to two lines, then cuts it** (line clamp 2, 14px).
  The row-number column narrows from 36px to about 28px (still fitting "13"); plan lines move with
  it.
- **A finished scene folds in chat to its record line** (`SP2-22`), read from its `scene.ended`
  post's `system_data.record_line`. A scene ended before this ships has none and folds as today.

## Deploy

- No migration (the situation's is in `scene-setup-ideas.md`). Scenes active at deploy have no
  situation and are ended with a line like any other.
- **A tab still on old code** ends a scene without a line and gets the 400. Word the message for
  that reader: "Write a line for the Public Record to end the scene. If you can't see that field,
  reload the page."
- The new `scene.peer_claimed` post reaches old tabs as an unknown system code: check that they
  draw it as a plain log line rather than failing (an unknown family draws no mark by design).

## Verify

At 375px, before and after: the focus player; a player with a peer present; one without; claiming
from the list (and losing a race); ending with and without a line; the record with a 90-character
line; an old scene (seeded before the change) in Play and in chat.
