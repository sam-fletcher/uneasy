---
title: "While one player's peace terms are open, may another player pay their cost of battle?"
checked: "RULINGS, Make War read. 2026-12-24: the proposer can't pay while their own terms are open. 2026-11-30: an outsider may join and pay while terms are open, and Waiting On names the voters, not a payer. Neither covers a payment from someone already in the war, and the owner hasn't been asked. Read in the code on 2026-12-24, not tried."
---

An example. alice has less power than bob, so she paid first this row. bob, next, proposes peace instead of paying. carol
then joins bob's side, so alice owes one more cost, against carol, and is first in line again.

alice's screen shows the vote and no payment form. The server would still take a payment from her, sent from an old tab
for example: `mwPayBattleCostInTx` (`handler/plan_make_war_payments.go`) checks whose turn it is, not whether terms are
open.

- **Refuse it (recommended):** nobody in the war pays until the vote closes, as the screens already work. An outsider's
  payment to join still goes through.
- **Allow it, as built:** only the proposer is refused.
