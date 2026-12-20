---
title: "A demanded plan: a red hand beside each option the keeper now receives, and the card it opens"
order: 121
after: next/demand-finished-line-and-who-line.md
---

Build from [A demand on someone else's plan](../../decisions/screen-anatomy/a-demand-on-someone-elses-plan.md),
the bullets "A red hand button sits beside…" and "Every hand opens the same card", and boards `ST3-01` to
`ST3-03` on the canvas it names.

**Why.** When a Make Demands winner keeps the assets, the player choosing must know before they pick that what
an option gives the preparer now goes to someone else. The owner ruled out saying it in changed sentences, and
ruled out the who-line. A small red hand beside the option says it, and opens the detail.

**What to build.**

- **Each plan says which of its options or steps give the preparer an asset** the keep-assets winner now
  receives. That is data beside the option's definition, not a sentence. Start from where the code already asks
  who receives (`planActors`' recipient, and `git grep -n "keep_assets\|recipientID" -- frontend/src/lib/components/plans`).
- **A hand button beside each such option**, only when the keeper isn't the preparer. Red, the demand's hand,
  with an accessible name ("About sol's demand"). Its tap box follows the rule for "?" marks in
  [Concepts where they're met](../../decisions/screen-anatomy/concepts-where-theyre-met.md).
  Where the option is itself a button or a pickable card, the hand sits beside it, never inside it: a control
  inside a button is not reliably reachable by a screen reader, the fault
  `next/card-picker-checkbox-has-no-name.md` records for the card picker's tick box.
- **One card from every hand**: "sol's demand" and the four rows of the open finished line, anchored to the
  hand and closing as an asset's peek does ([Asset peeks](../../decisions/screen-anatomy/asset-peeks.md)). No
  sentence in it. The who-line's hand and the finished line's hand open the same rows.
- **It opens in a watcher's copy**, since it only reads: `HelpMark.svelte` shows how a "?" stays live in a copy
  (`data-reads`, `copyGuard`).

**Check each plan against the rule, not a list:** an option gets a hand if, with no demand, it would give the
preparer an asset. Nothing else earns one: a secret, a look underneath or an answer a step uncovers stays the
preparer's, and no draw moves it (design principle 9, "What the demander knows"), so Seek Answers' reveal and
Clandestinely Liaise's look get no hand. Where the rulings (`docs/rulings/`, Make Demands) don't say whether an
asset goes to the keeper, file a question; don't guess.

**Done when** on every plan where the Make Demands winner can keep the assets, each such option carries the hand from every seat that
sees the step, the card reads the same from each, and a plan with no demand is pixel-for-pixel as it was.
