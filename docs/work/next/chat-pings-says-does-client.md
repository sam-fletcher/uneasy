---
title: "Chat, client: pings, and a peer's Says / Does"
order: 61
---

From the chat pings and editing design board (`notes/chat-pings-board.md`). The rulings are
in the private decisions file, under Chat and the action log: "Pings", "Speaking in a scene,
and the message box". The boards are on the board's canvas (pass 1 row 2; pass 2 rows 1 and 3;
pass 3 row 1).

**Starts after two PRs merge:** the chat server PR (branch `claude/chat-server-pings-edit…`),
whose body lists the final API, and the message box restyle (branch `claude/chat-box-colours…`).
Both touch what this builds on. The coordinator writes the brief from the merged API.

What it builds, all in the chat (`ChatPanel.svelte` and what it uses):

- **The @ list.** Typing `@`, or tapping the @ in the box, opens a list scoped by who you speak
  as: as a peer, "Peers in this scene" (an unclaimed peer is listed greyed out, "unclaimed:
  nobody speaks for it"); as yourself, the players at the table. Picking one inserts the name;
  on send the client turns each picked name into the server's id token.
- **Mentions in the feed.** A token shows as the current name: a player in their colour, a
  peer in italics in its owner's colour. A message that pings you is marked for you alone,
  and the Chat tab (and the column's name) carries the red dot while it is unread. Being
  pinged adds nothing to the header's waiting marks.
- **Says / Does.** A two-way toggle beside the persona picker, only while you speak as a
  peer. In the box, what the app adds is grey: Says frames your words in grey quotes (a grey
  "…" when empty, and no grey quotes once you've typed your own), Does starts with the
  peer's name in grey. The closing quote follows your last word, which needs a layer drawn
  behind the text box (the usual auto-grow technique); if that fights iOS wrapping, the
  opening quote alone. In the feed: Says shows the name above and the words in curly quotes;
  Does is one sentence starting with the peer's name in italics. Posts from before have no
  voice and show as they do today.
- **The typing line names the peer** ("Lord Bram is writing…") when the typing event carries a
  peer that is in the active scene, otherwise the player.

Screens at 375px: the @ list as a peer and as yourself; a pinged player's feed and tab; Says
and Does, empty and typing; the feed with both; the typing line as seen by another player.
