---
title: "Answer 500 when a database read fails, not as though nothing was found"
order: 315
---

Some reads treat any error from the query as "there is no such row". A failed
database read then reaches the client as an ordinary answer, so the screen or
tap that asked can't say something went wrong. Found by reading the code, not
by making a read fail.

- `EnsureSession` ([auth.go](../../../middleware/auth.go)) ignores any error
  from `GetSessionWithAccount`. A signed-in player is treated as signed out:
  `getMe` gets a 401 and the sign-in page shows them the form.
- `GetPostAnchor` ([posts.go](../../../handler/posts.go)) answers 404
  "no matching post" for any query error. A jump from the Public Record reads
  that as a line with no post behind it and stays silent (`resolveAnchor`,
  [chatFeed.ts](../../../frontend/src/lib/chatFeed.ts)).

The fix is to tell `pgx.ErrNoRows` from every other error and answer 500 for
the rest. Search for other places with the same shape (a query whose `err` is
answered with a 404 or a 401, or dropped) and fix them together.
`EnsureSession` never rejects a request today, so a public route must still
answer when the session lookup fails.
