---
title: "Send a transaction's WebSocket events after it commits, not as it goes"
order: 97
---

`Store.InTx` says it plainly: broadcasts made inside the callback go out before the commit, so if the
commit or a later statement fails, clients have been told about state that was rolled back. The
Make War join (`handler/plan_make_war_join.go`) narrows this to a database error by validating every
payment before making any, but the effects it calls (`breakMarginalia`, `EmitMarginaliaTorn`,
`emitAssetDestruction`, the secret-visibility grant) still broadcast inside the transaction.

What a ghost event can do today: show a note torn, or an asset destroyed, on other players' boards until
they reload. It cannot reveal a secret: `secret.visibility_grant` carries only the asset and player ids, and
the client re-reads what it may see from the API, which reads committed rows, so a rolled-back grant gives
it nothing.

The fix is shared infrastructure, not a Make War change, which is why it is its own item. Collect a
transaction's broadcasts and send them after commit: for example a recording `hub.Manager` (or an
interface the effect helpers take) that `InTx` hands to its callback and flushes on success. Every effect
helper that takes a `*hub.Manager` is then safe to call inside a transaction. Posts written through
`EmitSystemPost` need the same treatment, since they broadcast the saved post.

**Model:** Opus: it touches the hub and every effect helper, and the failure mode is subtle.
