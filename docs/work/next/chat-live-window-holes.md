---
title: "Three ways the live chat window is left with a hole in it"
order: 335
---

Found while fixing late answers for the chat window (`chatFeed.ts`); all three come from reading the code, not from
making them happen, so reproduce each (a held request, a socket closed by hand: `lost_connection.spec.ts` has the
switches) before fixing it. Each leaves a gap that no later request fills, because every catch-up asks for posts
after the NEWEST one held, and a post that arrived live is newer than the hole.

- **A chat catch-up that fails.** `loadGameState` in the table page catches a failed `reconnectResync` and carries
  on ("tolerate; WS events + the next resync keep us eventually consistent"). The buffered live events are then
  drained and appended after the posts the catch-up never fetched, so the next resync starts after the gap. The
  comment is only true if the next resync asks from the last post it was sure of, not the newest held.
- **A post that arrives while "Return to now" is out.** In history mode `appendLivePost` ignores live posts, and
  `loadInitialWindow` replaces the window with what the server read when it answered the request, which can be
  before a post that arrived in between. The window then goes live without it, and the next live post lands after
  the gap.
- **A "Return to now" that was already out when the connection came back.** `reconnectResync` does nothing in
  history mode, so nothing catches the window up afterwards, and the return's answer can be older than what the
  reconnect would have fetched. (`reconnectResync` says "Return to now fetches the newest posts" for a catch-up it
  drops; that holds only when the return was sent after the reconnect.)

A cursor alone (the newest post the window is sure is contiguous, beside `syncedAt`, which a resync asks from) fills
the first hole at the next reconnect only. It does not fill the second or third: nothing resyncs after a return, so
the return would have to fetch what follows its own answer, or a landed return would have to resync. Either way,
`mergeAppend` appends without sorting, so a fetch that lands after live posts have been appended would put older
posts after newer ones; sort by id, or insert by it. Decide the design with the tests: a post that arrives during
each request must be in the window afterwards, in order.
