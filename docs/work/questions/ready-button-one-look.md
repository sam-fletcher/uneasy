---
title: "One look for \"I'm done, but can still change it\"?"
checked: "The private decisions file (round 16's watcher copy: 'done but still changeable keeps their own live screen', and round 21's ruling for Shake-Up picks), and the three buttons in the code. Round 21 picked the Prologue's green button for the Shake-Up but didn't rule on the dice roll, which already ships the other look."
---

The app says "you're done, tap to take it back" in two ways:

- The Prologue closing (`ClosingStage.svelte`): a green button, "Ready ✓ (tap to undo)".
- The dice roll (`DiceRollPanel.svelte`): a grey secondary button, "Unready".

Design board r21 chose the green button for Shake-Up picks (`next/shakeup-react-screen.md`).
Should the dice roll match? Recommendation: yes. The green button says both the state and the way
back, and a bare "Unready" reads as a state rather than a button. The dice roll's "Rolled" and
"Ready (nothing left to add)" variants would keep their words on the green fill.
