---
title: "Clandestinely Liaise: the two seats' simultaneous submissions share one unlocked blob"
order: 70
---

Found by the plan-write-races session (`notes/plan-write-races-02cd68.md`), by reading; not reproduced.

A liaison has two seats, and the keep-secret, Things We Share (`share-choice`, "both players
simultaneously choose one option") and redelay steps each fill a seat
(`handler/plan_clandestinely_liaise_phases.go`, `plan_clandestinely_liaise_helpers.go`). Each route
reads `resolution_data`, writes its seat and saves the whole blob. Two seats submitting at once can
lose one of the two writes, and the "both are in" check (`clRevealSharesIfBothIn`,
`clAdvanceToRedelay`) reads the same stale copy, so the reveal or the advance can be missed (the table
waits on a seat that did submit) or run twice.

`keep-secret` also creates a secret row in its own transaction and saves the blob separately.

**The fix:** the shape used for `join-council` (this session): `LockPlanForUpdate` at the top of one
transaction through `deps.InTx`, the "both in" check and the seat write under it, the reveal and the
broadcasts after the commit. `keep-secret`'s secret insert joins the same transaction.

**Done when:** an integration test fires both seats' `share-choice` at once and the reveal runs once
every round; it fails on `main`.
