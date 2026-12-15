---
title: "A festivity guest's own move is rebuilt when the copy above it changes"
order: 323
---

The same shape as the war's Join pick, found in the audit of that fix. A watcher's copy of a
step is drawn as the first player the game waits on, and `ResolvingCard` keys its whole body on
whose copy it is (`{#key watching ? (f?.heading?.copyOf ?? null) : null}`, so that when the first
waitee finishes and the copy moves to the next, the step is drawn fresh).
`HostFestivityPanel` draws the viewer's own optional moves ("While you wait": a guest's make or
mar choice, `HostChoosing`, `HostPendingMar`, the hold over the host, `InsistFlow`) inside that
body, so they are rebuilt with the copy. Typed text is saved (`saveTyped`) and comes back; a pick
of an asset or a half-made choice does not.

Not reproduced: it needs a festival where the viewer is a guest with a move of their own while
the first waitee changes under them. The war's version was reproduced by holding the row state
back until after the viewer's tap (`slowRowState`; the spec is in `make_war.spec.ts`, "an
outsider’s Join pick and payment survive the payer changing").

What it should do, as the war's now does: the copy is drawn fresh, the viewer's own move is
not. `MakeWarPanel` keys only its copy part (`copyOfKey`) and leaves the move outside the key. The
card's body is a snippet, so the likely change is a second snippet on `ResolvingCard`, drawn
after the keyed one, which `HostFestivityPanel` fills with its own moves. Check every
`ResolvingCard` caller for a move of the viewer's own; the festivity is the only one that
draws one today (`git grep -n "own-moves"`).
