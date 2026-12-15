---
title: "Three failed roll fetches in a row leave the roll with no participants until a reconnect"
order: 346
---

Found reviewing #505 after #501 limited the retries. `fetchRoll` (`ws-handlers.ts`) tries
`ROLL_FETCH_TRIES` (3) times, `ROLL_RETRY_MS` apart, and then shows the roll as announced (empty
dice, votes and participants) and stops. Nothing asks again until the next resync, so a roll whose
fetch failed three times in a row, on a flaky line, has nobody in it: the roller cannot be told from
a roll with no participants.

Checked against the code: the final `catch` branch assigns the announced roll with `[]` for all three
and calls `claimLatest()`; there is no timer after it.

Likely fix: after the last failure, keep asking at a longer interval while the roll is on screen, as
the table does for the plans (`loadGameState` returning false makes the connection resync again), or
say on the roll's panel that it could not be read, with a button.
