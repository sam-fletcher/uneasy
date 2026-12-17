---
title: "Spoils that couldn't be taken come back when the surrendered player takes a new main character"
order: 356
---

A surrender claim against a player with no asset left is filtered out by
`mwFulfillableSurrenderClaims` (`handler/plan_make_war_costs.go`), but its row
stays open. When that player takes a new main character, the claim counts again
and the opponent can take it. One war is enough. Run in the review of PR #543.

The ruling of 2026-12-02 (`docs/rulings/plans/make-war.md`) says those spoils are
skipped, because there is nothing to take. So the claim should be closed for good
by the move that leaves nothing (the surrendering payment, or another claimant's
take), not filtered on each read.

`questions/war-second-war-payer-has-nothing.md` is about the same moment in a
second war: check whether its answer settles this too.
