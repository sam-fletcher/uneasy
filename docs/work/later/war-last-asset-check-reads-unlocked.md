---
title: "A war payment can destroy the payer's last asset without their surrender if another is taken as they pay"
order: 344
---

**Rare:** needs a second move within the one payment request.

A break that would destroy the payer's last live asset must be their surrender
(`mwPayBattleCostInTx`, `handler/plan_make_war_payments.go`). That check reads the
payer's assets without their locks, before the payment locks the one it breaks. A
move that takes or destroys another of their assets in between, or tears the
picked one (a plan, or another war's payment), leaves the check answering from the
old board: the payment lands, the payer has nothing, and they have not
surrendered. It needs two moves within one request. Read, not run.

Locking the payer's live assets by id before the check, as the join does with
`LockAssetsByOwner`, would settle the tear and the take of an asset they own. Keep
the lock order: the war, then assets by id, then marginalia.
