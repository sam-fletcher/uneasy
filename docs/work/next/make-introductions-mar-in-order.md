---
title: "Make Introductions: run the mar in order, fates first, then the writing"
order: 62
---

Ruled 2026-12-02: "the game waits on one step at a time" is a general rule, and Make Introductions' mar is
the sixth place that breaks it. Today the preparer settles each newcomer's fate while a recipient or author
writes another newcomer's marginalia, so two players can owe different steps at once.

- The preparer settles **every** newcomer's fate first. Only then are the recipients and authors owed their
  writing (a "not who you thought" newcomer is written by another player once its fate is set).
- Waiting On names only the players owed the current step, and the server refuses the writing routes until
  the fates are done. The pattern is the five places sequenced in PR #188.
- The step heading then names one ask at a time. Its two-ask wording ("the newcomers", for what the two
  asks share) goes, as no other heading needs it.
- No closing summary of the fates: each is already logged as it's settled.

**Start after PR #237 merges:** it locks the same handler's writes (`handler/plan_make_introductions.go`).

**Files:** `handler/plan_make_introductions.go`, `plans/MakeIntroductionsPanel.svelte`, the row-state gate.

**Model:** Sonnet. Server state, Waiting On and the panel move together.
