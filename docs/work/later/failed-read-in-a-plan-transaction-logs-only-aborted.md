---
title: "A read that fails and is dropped inside a plan step's transaction leaves only \"current transaction is aborted\" in the log"
order: 345
---

**Rare:** needs a database failure.

Inside a transaction, a failed query puts Postgres in the aborted state: every
later statement fails with `current transaction is aborted, commands ignored
until end of transaction block` (SQLSTATE 25P02). When code drops the failed
query's error, the *next* statement's error is the one that reaches the log, and
it never names the real cause. The player's answer is clean (500 with the
server's words, nothing written), so this costs only the diagnosis: the log says
the transaction was aborted and not why.

The review of the failed-read work made it happen with a failed rank read in
Seek Answers' ask-question:
[plan_seek_answers_routes.go](../../../handler/plan_seek_answers_routes.go)
(`targetRank, tErr := playerRankInCategory(...)`, then
`vetoable = tErr == nil && pErr == nil && targetRank < preparerRank`: a failed
read reads as "not vetoable" and the next write in the transaction fails).
From reading, [asset_effects.go](../../../handler/asset_effects.go) has the same
shape in `breakAssetWrites` (`_ = q.GrantSecretVisibilityForAsset(...)` and
`destroyedRows, _ := q.DestroyIfAllMarginaliaTorn(...)`), and in the take's
writes: `updated, _ := q.GetAssetByID(...)` in `takeAssetWrites`, then
`grantSecretsOnTakeWrites`, whose own `_ = q.GrantSecretVisibilityForAsset(...)`
is dropped too. Those take writes are not only Make War's: `takeAssetEffect` wraps
both for the common case (its comment says so), so the dropped grant is shared by
every take. Another: the
Shake-Up's bump-a-rank effect ([shake_up_effects.go](../../../handler/shake_up_effects.go),
`updated, _ := q.ListRankingsByGame(...)`) runs inside the commit's transaction
(`applyShakeUpEffect` is called from `shakeUpCommitInTx`, under `inTx`), and the
statement after it (the log post) is the one that fails. `planRollIsMar` had it too; #511 fixes that one, so it is
left out here.

This is the same family as
[failed-read-checks-let-writes-through.md](failed-read-checks-let-writes-through.md)
(a dropped read error, which that item fixes outside a transaction, where a
failed read lets a write through). Inside a transaction the failed query stops
the commit anyway, so the harm here is the lost cause, not a wrong write. That
file is rewritten by another PR, so this is a separate item to link to it.

**Fix:** return the error from each dropped call (`return fmt.Errorf("...: %w",
err)` inside the transaction, so `respondHTTPErr` logs the real cause once), and
for `vetoable` fail the request on a rank read that errors, as the other reads
there do.

**The guard can't see it.** `failed_read_guard_test.go` and
`server_error_guard_test.go` read the source for the common forms of a swallowed
error on a lookup that answers a 404 or a 500; a dropped `_`, or an
`err == nil` inside a boolean expression, is not one of those forms, and the
response is clean, so no answer-checking test fails either. Two ways to catch it:

- A source scan of `handler/` (non-test) for a call on `q` or `tx.Q` whose error
  result is assigned to `_` (`_ = q.X(`, `v, _ := q.X(`), with the few that are
  best-effort on purpose listed in the test and each given a reason. The
  existing guards' structure is the model.
- A runtime check next to `postFailing` in
  [failed_read_writes_integration_test.go](../../../handler/failed_read_writes_integration_test.go):
  fail the nth query of a plan step's transaction, capture the log, and assert
  the log line names the failed query and does not end at "current transaction
  is aborted". It sees what the source scan can't (a helper that swallows the
  error for its caller), but needs one case per route.
