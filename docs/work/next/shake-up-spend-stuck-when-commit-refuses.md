---
title: "A Shake-Up spend whose commit refuses can be neither paid nor abandoned"
order: 323
---

A spend that commits at its base cost (`extra == 0`) has no way out when its effect
refuses at commit. `shakeUpCommitInTx`
([shake_up_pay_abandon.go](../../../handler/shake_up_pay_abandon.go)) ignores `intent` in
that case, applies the effect, and the refusal rolls the transaction back, so the
spend stays open and every retry reads the same refusal. `abandon` is only
accepted when the cost was raised (`extra > 0`), so the spender cannot back out
either, and the category waits on them.

Found while reviewing the 500-text change. It is older than that change: on `main`
the refusal rode a 500's text, but the spend was just as stuck.

**How a player gets there.** Claim a title on your own peer while it holds three
notes. While the spend is open, add a fourth note to that peer: `AddMarginalia` has
no phase check, and the UI offers it (`RetinueView.svelte`: `canAdd` is the owner's
own live peer with fewer than `MAX_MARGINALIA` notes, and `addBlockedReason` gates
only the Prologue's card assets). Commit then answers "that peer has no free
marginalia slot for a title", every time. The same shape is open to any effect that
re-checks at commit: a title claimed by someone else meanwhile, a take or break
target destroyed or changed hands meanwhile (`shake_up_effects.go`).

The fix is a design call, so it may want a question for the owner first: let
`abandon` apply to a spend whose commit refuses (the announce consumes the spender's turn either way,
as the comment in `shakeUpCommitInTx` says), or close the door by refusing
a note on a peer that a spend has open (the announce already re-checks its target),
or both. Check `docs/decisions/` ADR-008 before choosing.
