---
title: "Game words: one phrase for the duel's type, and no \"Focus:\" on the scene panel"
order: 66
---

Ruled 2026-12-02: each game value has one phrase wherever the app says it, and a game word the app doesn't
explain isn't used (round 20's test, applied beyond "status").

- **The duel's type** reads "a duel of wits" or "a duel of arms" in every sentence, and the chip that picks
  it says "Wits" or "Arms". Today the chip says "Wits / Trial" (`duel/DuelTermsFields.svelte`) and the
  heading says "a trial of wits" (`ProposeDuelPanel.svelte`, the `against` snippet). The log line and the
  festivity banner already say "a duel of wits".
- **The scene panel's "Focus: <name>" line** (`SceneDetailsPanel.svelte`) becomes "Set by <name>" on a scene
  a player set on their turn, and "<name>'s plan" on a plan's scene (where the server stamps the preparer).
  The panel already knows which kind it has.

**Model:** Haiku.
