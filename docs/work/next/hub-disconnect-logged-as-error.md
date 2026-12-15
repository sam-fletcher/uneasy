---
title: "An ordinary disconnect is logged as an error"
order: 316
---

When a player closes the tab or drops off, `writePump` (`hub/hub.go`) tries to
close a connection that is already gone and logs the result at ERROR:
`writePump: close connection … use of closed network connection`. A full e2e run
wrote 904 of them among 910 error lines, so a real error is hard to see in
production's log. Found while testing `coder/websocket` 1.8.16; 1.8.15 logs the
same number, so the update did not cause it.

Say nothing when the connection was already closed (`net.ErrClosed`, if the
library's error still unwraps to it; check), in both places `writePump` closes
with `StatusNormalClosure`, and keep the error for anything else.

In the same log, `could not load posts` and three like it are ERROR lines for a
request the player cancelled (`context canceled`). `respondInternalErr`
(`handler/respond.go`) is the shared place that could quiet those too.
