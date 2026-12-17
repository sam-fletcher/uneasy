---
title: "Log the best-effort reads of a table state load that fail"
order: 324
---

**Rare:** needs a database failure.

`loadGameStateReads` ([phases.go](../../../handler/phases.go)) keeps nine reads
best-effort on purpose (laws, rumors, treaties, truths, tones, activity,
rankings, the seen markers and the plan tokens): a failure costs the one thing it
feeds, and the client keeps what it holds. But each is written
`out.xOK = e == nil`, so the error is dropped and nothing reaches the log. A
database that fails one of them on every load shows up as laws or rankings that
never refresh, with no line to find. The two reads this PR touched there (the
Prologue round, and the row state, which now fails the load) do log.

Give the nine one small helper that records the error and returns the `OK`
flag, so a failing read leaves a log line and the answer is unchanged.
