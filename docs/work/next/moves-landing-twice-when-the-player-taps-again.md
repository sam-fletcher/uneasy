---
title: "A move that finished after the player's phone dropped lands twice when they tap again: marginalia, secrets, chat"
order: 343
---

Found reviewing #516 (`MovesOutliveTheConnection`). A move now runs to its end when the client goes, so a player who
sees an error and taps again sends a second copy of a move whose first copy landed. The client has no automatic
retry (plain `fetch`), so this is the player's own second tap, the same one that already doubled a move when the drop
came after the commit. What #516 adds is the drop before the commit, where the first copy used to be cancelled.

The reviewer dropped the connection after each query of each move and tapped again. Doubles, over every drop point:

| Move | On `main` | With #516 |
|---|---|---|
| add marginalia (`POST /assets/{id}/marginalia`) | 4 of 9 | 9 of 9 |
| write a secret (`POST /assets/{id}/secrets`) | 3 of 7 | 7 of 7 |
| chat post (`POST /tables/{id}/posts`) | 1 of 7 | 7 of 7 |

Marginalia matters most: each one uses one of an asset's four slots, so a double costs the asset a slot it can't
get back. Chat is a visible duplicate line. The row summary (`POST /tables/{id}/rows/{row}/summary`), feedback and
creating a table have no guard either (the reviewer read them; not dropped).

Unique indexes already stop the doubles for `extra-peer`, `replace-main-character`, tone topics and active scenes.

A fix to look at for marginalia and secrets: treat the same words on the same asset, from the same player, a few
seconds later, as already saved: answer the existing row (200 with it) instead of inserting a second, inside the
transaction that checks the position. For chat, the same words from the same player in the same scene within a few
seconds, answered with the existing post. The window is short and the words identical, so a player who really means to
say the same thing twice has to wait a moment. The alternative, a client-generated request id the server remembers
for a minute, covers every move at once but needs the client to send one.

Test it with the real-socket helper of `moves_outlive_connection_integration_test.go` (`dropRequest`) dropping after
each query, then the same request again, and counting rows.
