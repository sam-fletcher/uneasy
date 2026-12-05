# Chat pings and editing: design board

A design board with the owner, 2026-12-05, three passes on its own canvas (linked from the
private design README). The rulings are recorded in the private decisions file, under Chat and
the action log: "Pings", "Editing a chat message", "Speaking in a scene, and the message box".

## What was ruled

- **Pings:** typed with `@`, stored as ids. Who you can ping follows who you speak as (peers in
  the scene, or the players). A peer's ping goes to whoever can speak for it; an unclaimed peer
  pings nobody. A ping reminds once, at the target's own cadence, and gets through a muted
  wait; the push never quotes. Being pinged is a red dot on Chat, not a waiting mark. Rejected:
  a "To:" picker, replies, @everyone, repeating reminders.
- **Editing:** your latest message only, "(edited)", no persona change, no delete. ↑ on a
  keyboard, long-press on a phone, edited in place. Reactions deferred (`questions/chat-reactions.md`).
- **The message box:** one 44px line that grows, @ inside it, Send a square paper-plane. The
  persona picker loses its "Speaking as" label.
- **Says / Does** for a peer, with grey affixes in the box (quotes, or the peer's name).
- **Colours in a scene:** peers in italics and full colour; table-talk smaller and tinted.
  Outside a scene, table-talk is unchanged. This supersedes the muted "mask" colour.
- **Wording:** chat says "peer", not "character". Rejected: a "Story only" view.

## Where the build stands

Split by the coordinator into four pieces, because every client piece edits `ChatPanel.svelte`:

1. **Chat server** (pings, voice, editing, typing persona, read-marker rewind): started
   2026-12-05, its own session and PR.
2. **Message box and scene colours** (client only): started 2026-12-05, its own session and PR.
3. `next/chat-pings-says-does-client.md`: starts once 1 and 2 merge.
4. `next/chat-editing-client.md`: after 3.

Found while shooting the screens as built: non-focus players never saw the persona picker.
Fixed in PR #303.
