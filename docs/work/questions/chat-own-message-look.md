---
title: "How should your own chat message look before the server has it, and where does a failed one show?"
checked: "Decisions, Chat and the action log, and ADR-010 read. ADR-010 rules where the unconfirmed copy is kept (beside the feed's list, never in it). Neither says how it looks or where a failure goes."
---

The owner wants your message to appear the moment you tap Send (2026-12-15). Two looks to settle first, drawn at
375px:

- **Not yet confirmed.** Slightly faded was the suggestion; its text must stay readable.
- **Failed.** Today the error repeats the unsent message at the box. With the message already in the feed, the
  failure and "send again" could sit on the message instead. That also covers a box that already holds new words.

The build waits on this: [the item](../next/chat-own-message-shows-at-once.md).
