---
title: "Drop a chat fetch that answers after the window was replaced"
order: 325
---

A jump from the Public Record and "Return to now" both replace the chat's
window of posts. A request sent for the old window can answer afterwards and
is applied to the new one. Found by reading the code, not by making each one
happen; each needs a slow connection and a tap while a request is out.

In [chatFeed.ts](../../../frontend/src/lib/chatFeed.ts):

- `fetchOlderPage` prepends the page it asked for before the swap, so the feed
  shows old posts with a gap after them, and `hasMoreBefore` is the old
  window's answer.
- `reconnectResync` checks for history mode only before its request, so a jump
  made while it is out gets the newest posts appended to a historical slice.
  When the answer is truncated (`has_more_after` or `edited_has_more`) it calls
  `loadInitialWindow` instead, which replaces the slice the player jumped to
  with the live window.
- "Return to now" (`returnToNow`) and a jump don't know about each other.
  `RecordJump` ([recordJump.svelte.ts](../../../frontend/src/lib/recordJump.svelte.ts))
  drops an earlier jump's answer, but an earlier return can still land on a
  later jump, and the other way round.

One counter of window replacements in `chatFeed.ts`, read before each request
and compared after it, would cover all three. Each wants a test that answers
the older request last.
