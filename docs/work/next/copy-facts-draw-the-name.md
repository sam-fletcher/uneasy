---
title: "In a watcher's copy, a fact names the player instead of saying \"you\""
order: 352
---

The owner's ruling of 2026-12-24 (design principle 10, the worked case on giving up a peer): bob, watching alice give up
a peer, reads "A peer leaves your retinue"; it should read "A peer leaves alice's retinue".

`shared/PlayerName.svelte` with `reader` says "you" when the name is the screen player's (`screenPlayerContext.ts`), and
in a copy that is the player being watched. Inside a copy it should draw the name. `<SlotText reader>` does the same for
names in a string. The viewer's own part below a copy is wrapped in `plans/shared/AsPlayer.svelte` and keeps its "you".
The screen player also decides which asset cards show their at-risk red, and that must not change.

**The labels a screen reader hears** are built apart from the drawn words: `plainSlots` with
`readerID: ctx.currentPlayerID`, in `plans/propaganda/PickOptions.svelte` and `plans/rumors/PickOptions.svelte`. In a copy
they must name the player too, or a screen reader still hears "your".

Rewrite the comments in both files that say a copy reads as the actor's screen does, and the paragraph "A fact's name
reads" in `docs/style/inline-text.md`. Test it from every seat with
`plans/standInFixture.ts`. "you" and "your" typed directly into a sentence are out of scope: a copy keeps the actor's
words there. So is a list row labelled "You" (the actor's own row), which stays as ruled.
