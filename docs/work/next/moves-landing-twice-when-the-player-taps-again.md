---
title: "The row summary, feedback and creating a table land twice when the player taps again"
order: 343
---

Found reviewing #516 (`MovesOutliveTheConnection`): a move runs to its end when the client goes, so a player who sees
an error and taps again sends a second copy of a move whose first copy landed. Marginalia, secrets and chat posts are
guarded now (an `Idempotency-Key` the page keeps for an unsent draft, claimed first in the route's transaction:
`handler/move_requests.go`, `SavedText.sendKey`, and the "A move that made its row" paragraph of
[recurring-bug-shapes.md](../../decisions/recurring-bug-shapes.md)).

Left, each with no unique index and no key yet:

- the row summary (`POST /tables/{id}/rows/{row}/summary`, `CreateSceneEntry`),
- feedback (`POST /feedback`; it also posts to the Discord webhook, so a repeat must send nothing there),
- creating a table (`POST /tables`; a repeat is a second game).

Each is `moveKey` and `claimMove`/`recordMove` in its transaction, a new `moveKind`, a `repeated…` read of the row, the
page's `sendKey` on its form and the `keyedPost` header, and the same tests as `repeat_tap_integration_test.go`
(`dropRequest` with `inTx` at every query, two copies at once, a deliberate repeat). Creating a table has no draft to
hang a key on (`SavedText` is per seat and a new table has none), so it needs its own place to keep the key.

A roll's cast is not doubled by a second tap, but has the same lost answer: while the socket is silent, the retry is
refused as already cast, above a form that stays until the page reconnects or reloads. Every plan that
casts has it, Make Introductions' `finalize-peers` included.
