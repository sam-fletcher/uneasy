---
title: "Make Demands' draft: should the picker see the options already taken?"
checked: "docs/STYLE_GUIDE.md 'Play steps' (finished lines sit above the heading; the draft draws no line per pick) and the MakeDemandsPanel draft code: a watcher's mirror keeps four cards with 'Taken by <name>' on a taken one, but the picker's list is only the options still on offer. No text says what the picker should see of the taken ones. Open."
---

With the per-pick finished lines gone (owner ruling, 2026-11-30), a picker at 2 of 4 sees the two
options left, "2 of 4 picked" and nothing about who holds the other two. A watcher still sees all
four cards, a taken one reading "Taken by <name>". Should the picker's list show the taken cards
too (greyed, "Taken by ..."), the way the watcher's mirror does? It is a small change in
`MakeDemandsPanel.svelte`.
