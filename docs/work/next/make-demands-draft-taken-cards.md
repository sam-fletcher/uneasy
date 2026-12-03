---
title: "Make Demands' draft: keep the taken options, greyed, \"Taken by X\""
order: 68
---

Ruled 2026-12-02. When the per-pick finished lines went (2026-11-30), the reason was that the draft's cards
already show what is taken. Then PR #205 removed the watchers' "Taken by" cards, so now nobody sees who holds
which option: a picker at 2 of 4 sees the two left and a count.

The picker's list keeps all four options: the taken ones greyed, each saying "Taken by <name>" with the
player's shape. A watcher's copy is the picker's screen, so it gets them too.

**Files:** `plans/MakeDemandsPanel.svelte` and its test (around the draft cases).

**Model:** Haiku, if the panel already has who took what; Sonnet if it has to come from the server.
