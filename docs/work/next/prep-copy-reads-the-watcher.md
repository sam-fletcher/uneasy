---
title: "Preparation copies: \"you\" and the viewer's own marks follow the watcher, not the preparer"
order: 70
---

The Round 16 copy rule holds in every phase, preparation and scene setup included: a watcher's copy is
the acting player's own screen, in their words, "you" included. But `PlanPanel` applies `copyContext`
only while a plan is resolving (the comment near "Preparation and scene setup have their own mirror").
In a non-focus preparation mirror, and in the row-5 refresh picker, `ctx.currentPlayerID` is still the
watcher. So anything a prep form draws from "who is looking" reads from the wrong player in the copy.

Two reviews caught it on 2026-12-02, and each PR patched its own piece:
- PR #247 (asset cards): the at-risk red, through its new screen-player context.
- PR #241 (main-character line): Exchange Courtiers' prep form passes the focus player.

A third, unfixed instance, seen in #246's evidence: the preparation page's Explosive Finale notice. In
alice's copy of bob's preparation it says "This will be *their* one Explosive Finale plan", where bob's own
screen says "your" (`PlanPanel.svelte`, `finale-warning-head`).

**The task:** find every other place a prep form or the refresh picker reads `ctx.currentPlayerID` (or
`isFocusPlayer`-free "you" words) for what the screen shows, and make it follow the screen's player:
the focus player in a non-focus mirror. Prefer one fix in `PlanPanel`'s mirror path (the screen-player
context #247 adds) over per-form patches, and fold #241's patch into it. Don't change what
`ctx.currentPlayerID` means: other code reads it as the real viewer (their own payload, their secrets).

Grep first and list each hit in the PR: `git grep -n "currentPlayerID" frontend/src/lib/components/plans/*/PrepForm.svelte frontend/src/lib/components/plans/*Prep*`, plus the refresh picker in `MainEventView`. Viewpoints at 375px: the preparer, and a watcher whose own cards or peers appear in the form (the case that shows the bug), for at least two plans.

**Start after** PRs #241 and #247 merge: both touch this path.

**Model:** Sonnet. It's a seam (server state → client, across the watcher copy).
