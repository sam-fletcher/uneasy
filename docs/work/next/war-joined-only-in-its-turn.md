---
title: "With two wars on a row, the newer can be joined only in its own turn to pay"
order: 45
---

The rule is in [RULINGS, Make War](../../rulings/plans/make-war.md), "An outsider joins a war under way". Today every war that owes this
row can be joined as soon as the cost of battle starts, though the newer one can't be paid until the older is settled.

- **The rule** is `warJoinWindow` (`handler/wars_join.go`), which the join route and the war views share. The row state it is
  given already names the war whose turn it is (`WarID`), but it isn't told which war is being joined, so it needs that too. Check it reads right while the older war's peace terms are open.
- **The words:** the server's refusal (`mwJoinClosedMessage`) lists what may come first and doesn't name an older war;
  nor may the page's line (`joinClosedLine`). Say that the older war is settled first, and that this war can be joined then.
- **Test** both ways: refused while the older war owes, and while its terms are voted on; allowed once it is settled. The
  `two_wars.json` golden (`handler/testdata/war_state/`) says `join_open: true` for the waiting war, which becomes false.

Small, and it goes before `peace-talks-server`, which relies on it to keep a promised asset from being spent.
