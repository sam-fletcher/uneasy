---
title: "Reveals and duels: with no connection, the same error shows twice"
order: 33
---

Occasional and cosmetic, from reading only. When a submit fails, the reveal or duel reads its own state again. With no
connection that fails too, and both lines are drawn: "Could not reach the server…" twice. See `SimultaneousRevealInput.svelte`
(`loadError` above the submit's error) and, for duels, `ProposeDuelPanel.svelte` with `duel/SetupPhase.svelte` and
`duel/BoutsPhase.svelte`.

**Done when** one line shows, and it still goes once a read succeeds. Found by re-reviewing #635.
