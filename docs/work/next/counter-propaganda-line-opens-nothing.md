---
title: "Counter-propaganda's record line opens nothing until the plan it answers closes"
order: 100
---

**What a player sees.** A Spread Propaganda is marred and counter-propaganda is picked along with a second mar
choice that needs its own step (give a peer, or break an asset). Until the preparer performs that step, the Public
Record lists the counter as "Resolving", and tapping it does nothing: the line says "…" for a moment, and stays put.

**Why.** The line's tap asks for the counter's `plan.resolving` post. That post waits for the parent plan to close, so
that the counter's block opens in the chat after the parent's (`spPostCounterResolving`,
`handler/plan_spread_propaganda.go`). The plan itself is announced at once, so the record shows it first
(`applyCoOpt`, same file).

**Reproduced** with a throwaway integration test, set up like `TestSpreadPropaganda_CounterPropWaitsForTheParentsSteps`:
`GET /posts/anchor?code=plan.resolving&plan_id=<counter>` answers 404 while the parent owes its step.

**To decide** (words or behaviour a player sees, so the owner's): land on the parent's line ("was the top
interferer and may now spread propaganda"), leave the counter's line unpressable until it has a post, or say why
nothing opened. A tap that finds nothing says nothing anywhere else too (`RecordJump`, `lib/recordJump.svelte.ts`).
Other lines that find nothing need a table from before the post they ask for existed.

**Recommended at review of the change that added the "…", not yet ruled on:** land on the parent plan's line ("was
the top interferer and may now spread propaganda"), found by the server's anchor lookup. No new words, and no line
that does nothing.
