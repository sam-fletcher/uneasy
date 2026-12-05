---
title: "Chat, client: edit your latest message, and the long-press sheet"
order: 62
after: next/chat-pings-says-does-client.md
---

From the chat pings and editing design board (`notes/chat-pings-board.md`). The ruling is in
the private decisions file, under Chat and the action log: "Editing a chat message". The boards
are pass 1 row 2 (`CH1-23` to `CH1-25`) on the board's canvas.

**Starts after the pings and Says / Does client item**, because both change the same
component (`ChatPanel.svelte`). The server half (the edit route, the `scene_post.edited`
event, the read-marker rewind) comes with the chat server PR.

What it builds:

- **Only your latest message can be edited.** No persona change, no delete, no history: it
  shows "(edited)" afterwards. Says / Does may change on an edit.
- **Starting an edit:** ↑ in an empty message box on a keyboard; on a phone, a long-press on
  the message opens a sheet. The sheet has Edit (on your latest message only), Copy text, and
  Unread from here (moves your read marker back to just before that message). It needs the
  long-press handled without the browser's own text-selection callout, and must not clash
  with tap-to-show-the-time.
- **Editing happens on the message itself**: the message becomes a text field with Cancel and
  Save (secondary and main buttons), not the message box at the bottom.
- **Live:** another player's open tab updates the message when it is edited.
- **On a keyboard,** the sheet's actions also need a way in: a "⋯" on hover or focus.

Screens at 375px: the sheet on your own message and on someone else's; editing; "(edited)"
in another player's feed.
