---
title: "A failed move and the read that follows it each say so, so one lost connection shows twice"
---

A panel draws its own line when a read fails, and each control draws one when its move fails. A lost connection fails
both. The cure so far is `speaksFor`: the read's line is held back, not cleared, while a move is out or a line beside a
button says the same words (`docs/style/errors.md`, rule 1).

## Sightings

- 2026-12-29 (#678, fixed): sealed reveals, duels and a war's delay vote
- 2026-12-29 (#678, open): `MakeWarPanel.svelte` draws `warError` above the line beside a control in `CostOfBattle`, `PeaceFlow`, `WithdrawPeace`, `SurrenderClaims` and `WarJoin`; read, not run
