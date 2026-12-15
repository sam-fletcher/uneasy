---
title: "A jump from the Public Record can leave the post out of view"
order: 340
---

Found while writing an e2e case for a late answer, and measured on `main`'s own code: at 375px, with the chat
following the tail (never scrolled up), a tap on a plan line whose post is not in the window loads the window
around it and shows its FOOT, not the post. In `lost_connection.spec.ts`'s `longHistory` table the window is 880px
tall (the viewport 515px); after the jump `.feed.scrollTop` is 365, its maximum, the `jump-pulse` class is on the
post, and the post sits 223px above the top of the feed. Nothing then moves it.

No e2e case checks that the post is in view: they check `toBeVisible()`, which holds for a post scrolled out of
view. Don't trust the cause below; find it with a scroll log (`scroll` events on the feed, with times) around the tap.
What reading the code suggests: replacing the window shortens the feed, the browser clamps `scrollTop` to the new
foot and fires a `scroll` event, `onScroll` reads that as "at the bottom" and sets `stickToBottom`, and the
`posts.length` effect (or that flag) carries the feed to the foot after the jump's own `scrollIntoView` has run.
A reader who had already scrolled up before the tap (so `stickToBottom` was false) may land correctly: that is what
made the late-answer case pass without anyone noticing.

Done when: a jump lands the post in view from a chat that was following the tail, with an e2e case that asserts
`toBeInViewport()`, on a phone and in the two- and three-column layouts.
