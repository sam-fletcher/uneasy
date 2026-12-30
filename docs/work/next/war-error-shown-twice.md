---
title: "Make War: the panel can say a lost connection twice"
order: 100
---

Occasional and cosmetic, from reading the code only. On a bad connection a read of the war fails, and so does a move
from one of the panel's controls. Both then say "Could not reach the server": the panel's own line (`warError`,
`MakeWarPanel.svelte:363`) above the line beside the control (`:364`, or `:475` and `:490` for the viewer's own Join
and Withdraw).

The controls, under `frontend/src/lib/components/plans/war/`, at the line where each reports a failure:

- `CostOfBattle.svelte:109`
- `PeaceFlow.svelte:60`
- `WithdrawPeace.svelte:38`
- `SurrenderClaims.svelte:59`
- `WarJoin.svelte:126`

The delay vote had the same fault. `speaksFor` is the pattern (`SimultaneousRevealInput`, `war/DelayReveal`, and
`warLine` in `MakeWarPanel`): the read's line is held back, not cleared, while a move is out or a line beside a button
says the same words (docs/style/errors.md, rule 1). The panel already holds these controls' lines (`actionLine`,
`ownError`).

**Done when** one lost connection draws one line at each control, a war read that fails alone still says so, and
different words both show.
