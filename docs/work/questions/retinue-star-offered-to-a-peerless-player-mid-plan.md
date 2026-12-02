---
title: "Should the retinue's outline star be hidden, or shown with its reason, for a player with no main character mid-plan?"
checked: "RULINGS 'Assets and main characters' (2026-12-01): the server refuses both routes until the gate opens, and says nothing about the controls. DECISIONS 'Out-of-turn actions' (2026-11-30): one line wherever the star's window is shut, the star states the rule, and the forced replacement is a separate gate that doesn't change. Neither says what a star shows when the player has no main character, so the star's offer to a peerless player mid-plan is open."
---

Found while building the mid-plan refusal for the two routes (main-character-routes-wait-for-the-gate).

As built, `RetinueView.svelte` shows the outline star ("Make main character") on every peer that isn't the main
character, whatever the row state. For a player with no main character, `startMcSwap` skips its own window check
and calls the route directly. Mid-plan the server now answers 409 with "You'll choose a new main character once
this plan is over.", so the player sees a refusal from a control that looked live. Before this change the same
press promoted the peer, which was the hidden power.

Options: hide the star while the gate is shut for that player, or keep it and show the reason on it, the way
the window line already works for players who hold a main character. The window line is one line wherever
the window is shut (DECISIONS, Out-of-turn actions), so the reason should probably be one line too.
