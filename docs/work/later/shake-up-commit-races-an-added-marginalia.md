---
title: "A Shake-Up title commit that lands with a marginalia being added to the same peer answers a 500"
order: 326
---

**Rare:** needs a commit and a marginalia within the same few milliseconds.

`shakeUpClaimTitle` ([shake_up_effects.go](../../../handler/shake_up_effects.go)) reads
the peer's free slot (`titleRoomOf`) and then writes into it. `AddMarginalia` writes into
the first free slot too, and the table's `UNIQUE (asset_id, position)` is the only thing
that decides a tie. If the spender's commit and a marginalia they add (or send from a
second tab) land together on a peer with exactly one free slot, one of the two inserts
fails on that constraint. When it is the commit's, the transaction rolls back (the tokens
too, so nothing is lost) and the player reads the generic "The server had a problem. Try
again in a moment." A retry then finds the peer full and shows the picker, so it heals
itself, but the first answer is a 500 and a log line for what is a plain conflict.

Found while building the full-peer title pick (owner, 2026-12-15); the race is older than
it (a title with flavor text took the same slot the same way). It needs two requests inside
the same few milliseconds, so it is rare.

Two ways to close it, neither needing a decision: take the game's row lock the way pick,
withdraw and commit take the spend's (`lockOpenShakeUpSpend`) in `AddMarginalia` while a
spend is open, or have `shakeUpClaimTitle` treat `isUniqueViolation` on that insert as a 409
"that peer's marginalia changed: try again" (`isUniqueViolation` is in
[handler](../../../handler/)). The second is the smaller change.
