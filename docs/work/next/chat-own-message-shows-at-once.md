---
title: "Your own chat message appears the moment you tap Send"
order: 350
blocked: questions/chat-own-message-look.md
---

The owner wants this; it is valuable but not a priority (2026-12-15). It starts from the copy of the poster's own
message that [#527](https://github.com/sam-fletcher/uneasy/pull/527) added (merged 2026-12-16). Build it after
[the chat window's holes](chat-live-window-holes.md): both change `lib/chatFeed.ts`, and the holes can lose messages.

**Today.** Tapping Send empties the box and dims the Send icon. The message is then nowhere on screen until the
server has saved it and answered, about 0.7 s on the live site (ADR-010). A second message can't be sent meanwhile:
`send()` in `ChatPanel.svelte` returns while `sending` is true. #527 changes neither.

**Wanted.** The message is drawn at the tap, marked as not yet confirmed, and settles in place when the server
answers. Several messages can be sent in a row without waiting. If a send fails, nothing typed is lost and the
player can send it again, as now.

**What to build on.** #527 draws the server's answer beside the feed's list and never in it (`holdOwnPost`,
`settleOwnPosts` and `postsToDraw` in `lib/chatFeed.ts`, ADR-010). The new copy goes in the same place, from the tap
instead of from the answer. The reason it stays out of the list is in ADR-010: a reconnect asks only for what
follows the list's newest post, so a message in the list that others are still behind hides them for good.

**Traps**

- **The copy has no id before the answer, and the list drops copies by id.** The live message can reach the page
  before the answer does, and it doesn't say which send made it, so the message would show twice for a moment. The
  same words sent twice are two messages, so matching on the words alone is not enough.
- **Each send needs a key of its own.** The box holds one send key (`SavedText.sendKey`, `restoreSent`,
  `forgetSendKey`), which is enough only while one send is out at a time.
- **Order.** Two sends in flight can be saved in either order. Either send them one after another from a queue, or
  show that the order on screen is the one that was saved.
- **A failed send when the box already holds new words.** Today the error repeats the unsent message. With the
  message already in the feed, decide where the failure and "send again" go.
- **What the server decides.** The scene, the mentions and the time are stamped on the server. An unconfirmed copy
  has no "⋯", no ↑ to edit and nothing to ping, and must not move the read marker.
- **Reading history.** Sending takes the player to the newest messages. Today that happens after the answer.

**For the owner, before building:** how an unconfirmed message looks, and where a failed one shows
([the question](../questions/chat-own-message-look.md)).

**Done when** a browser test holds the server's answer and sees the message on screen without it, and others cover
the live message arriving before the answer, two quick sends in order, a failed send, a lost answer sent again
(`repeat_tap.spec.ts` shows how), and a socket cut in between, with each message shown once.
