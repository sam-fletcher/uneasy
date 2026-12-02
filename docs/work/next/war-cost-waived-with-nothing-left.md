---
title: "Make War: waive a cost-of-battle payment owed by a player who owns nothing"
order: 77
---

The cost of battle is paid once per opponent, from the payer's own assets. A payer who breaks their last
asset on one payment can still owe the next one that row. A payer whose last peer went in the plan before
can owe one too. Nothing in `handler/plan_make_war_costs.go` skips such a payer:

- `mwOutstandingCostsForWar` lists the payment;
- Waiting On names them;
- the row can't advance, and the payment screen has nothing to pay with.

Surrender claims on a player with nothing to take are already skipped (`mwFulfillableSurrenderClaims`,
`mwClaimableAssetCount`). That is the pattern to follow.

The owner ruled (2026-12-01) that the payment is waived, and the log says the payer had nothing left to
give. The player gets a new main character once the row's costs are paid (the gate ranks below the war
gates). Until then they keep playing without one.

**Do:**

- Drop a payment from the outstanding list when the payer owns no live assets, re-derived on the server
  each time. A waiver isn't a stored choice. Use the same live-asset count as surrender claims.
- Post the log line once per waived payment, naming the payer and the opponent. Deciding when to post
  it, and how to make sure it posts only once, is this session's design call. One option is to post it
  where a payment completes and the next payer turns out to own nothing. That needs care, because two
  wars pay one at a time and an outsider can join mid-step.
- Check that a waived payer still counts as a side member everywhere else: peace votes, surrender,
  claims against them.
- Integration tests:
  - the last asset breaks on the first of two payments, and the second is waived;
  - a payer who already owns nothing at the start of the row;
  - two wars, with the waiver in the older one.

**Verify:** use the drive-plan skill with a war of three players and a payer stripped to one asset. Check
at 375px that the payer, an opponent and a watcher each see the waiver line and the row move on.

**Model:** Sonnet. The post-once shape and its interaction with ordering across wars are left open.
