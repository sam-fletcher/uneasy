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

**Partly done (`hub.Held`, with the Host Festivity locking piece):** `Manager.Hold()` returns a `Held` whose
`Manager()` keeps every event sent through it, `Release()` after the commit and `Discard()` after a rollback. Host
Festivity's `hfRunLocked` (`handler/plan_host_festivity_lock.go`) uses it, so its effect helpers run inside the
transaction and announce after it, `EmitSystemPost` included (the log row is written in the transaction; its
broadcast is held). `Hold` is the mechanism the rest should converge on.

What is left, checked against `main`:

- The Make War join and payments still broadcast inside their transactions (above).
- Propose Decree's `join-council` / `decline-council` and Propose Duel's bout routes already broadcast after
  the commit (#233 moved them by hand: the route does its own broadcasts once `InTx` returns). They need no
  change, but they are hand-rolled, so a helper added to them later can still announce early.
- PR #237 (open, the four other plans' locking) leaves two places to move onto `Hold`: its hand-rolled
  `clAfterCommit` list in the Liaise helpers, and Make Introductions' `materializeDraftPeer` call, which still
  sends `asset.created` (and its log post) before the commit.
- Whether `InTx` should hand the callback a held manager itself, so no caller has to remember to.

**Model:** Opus: it touches the hub and every effect helper, and the failure mode is subtle.
