---
title: "Preparation copies: draw them through copyContext, so a watcher's view is mechanical"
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

**The task (widened, owner 2026-12-02):** a watcher's view should be a mechanical guarantee, as it already is
during resolution, not a per-plan hand-built mirror. Draw preparation and the Refresh row's watcher copy
through `copyContext` too, with the focus player as the copied player, so every prep form draws its copy
by construction. Then remove each prep form's own watcher branching where it only re-creates what the copy
gives (the `readOnly` / `isFocusPlayer` checks in `plans/*/PrepForm.svelte`; `prepMirror.test.ts` covers
today's mirror), and fold in #241's per-form patch and #247's `screenPlayerOf`, which become the plain
`ctx.currentPlayerID`. Keep `viewerID` the real viewer, as `copyContext` already does, for anything the
viewer may not see.

Grep first and list each branch in the PR. A branch that decides something from the real viewer (hidden
information, the viewer's own part) stays, and says so in a comment. Also check the main event's
non-plan screens (the scene panel, the main-character choice, the shake-up) for the same split, and list
what you find rather than changing it.

Proof is a test, not screenshots: for each prep form, a watcher's copy renders the same markup as the
preparer's own screen, apart from the greyed controls (the resolution panels already assert identical
HTML). Screenshots: before and after of one prep form as the preparer and as a watcher whose own cards or
peers appear in it.

**Start after** PRs #241 and #247 merge: both touch this path.

**Model:** Sonnet. It's a seam (server state → client, across the watcher copy).
