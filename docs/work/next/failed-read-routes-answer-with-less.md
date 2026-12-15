---
title: "Stop read routes answering with less when one of their reads fails"
order: 315
---

A route that only reads drops some of its errors and answers 200 with what it
did get. The client takes that as the truth and replaces what it had, so a
roll, its dice or a row's step can vanish from the screen with nothing said.
A lookup that *refuses* on a failed read now answers 500
([read_failed.go](../../../handler/read_failed.go)); these were left because
each needs its own error return.

- `GetActiveRollForGame` ([rolls.go](../../../handler/rolls.go)): a failed
  list of rolls, or of the open Shake-Up roll, answers "no roll"; failed dice,
  votes and participants answer empty lists. `GetRoll` drops the same three.
- `ListAssets` and `loadAssetEnriched`
  ([assets.go](../../../handler/assets.go)): failed marginalia and secret
  counts read as none.
- `loadPhaseSpecific` ([phases.go](../../../handler/phases.go)): a failed row
  state or Prologue turns leaves the field out of the table state.
- `currentGamePhase` ([turn.go](../../../handler/turn.go)) answers Shake-Up
  when it can't read the game.

Found by reading every place a query's error is consumed. Most of the others
are best-effort reads for a broadcast or a log line, which is fine.
