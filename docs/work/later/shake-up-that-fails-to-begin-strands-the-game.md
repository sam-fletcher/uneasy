---
title: "A Shake-Up that fails to begin after row 13 leaves the game stuck for good"
order: 306
---

**Rare:** needs a database failure, or the server stopping (a crash or a deploy), at one moment.

The turn's end past row 13 advances the row on its own statement and only then calls `BeginShakeUp`
(`finishRowAdvance`, [handler/turn.go](../../../handler/turn.go)). If `BeginShakeUp` fails, the game is left on
row 14, still in the main event, and no turn can end again: the next player can set a scene (its log line is
dropped), but ending it answers 500, because the scene's entries refer to a row the public record does not have.
Passing focus is then refused, the scene being still open. Nothing retries the Shake-Up.

It needs a database failure, or the server stopping, at that one moment.

**Reproduced** in a throwaway integration test: a three-player game jumped to row 13, the focus player's turn
scene ended, then `pass-focus` with `BeginShakeUp`'s `RefreshAllAssets` failing (`newStopAt`,
`handler/close_in_one_transaction_integration_test.go`). The pass answered 200 and the game was on row 14 in
`main_event`; the next player's set scene answered 201, both `end-scene` tries 500, and `pass-focus` 409.

The likely fix is one transaction for the last row's advance and the Shake-Up's start, or an advance past row 13
that a later request can retry without moving the row again.
