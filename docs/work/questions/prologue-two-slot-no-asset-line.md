---
title: "How should the chat line read when one claim has two slots with no asset?"
checked: "Private DECISIONS, 'Points replace ANY: the screens' (Q3): it fixes the one-slot line, 'alice gained no asset, and 16 on every track'. RULINGS says each such slot scores 16 or 8. Neither says how a claim with two such slots, or the 8-point case, reads."
---

The build keeps one line per claim, as the ANY line was, with the points summed:

- one slot, a card that moved this round: "alice gained no asset, and 16 on every track";
- one slot, a card the claimer already holds: "alice gained no asset, and 8 on every track";
- two slots: "alice gained no assets, and 24 on every track" (16 and 8 summed; "assets" plural).

The alternative is one line per slot, each in the one-slot form. That reads more simply, but a claim
with two such slots is rare and would post two near-identical lines. The wording is in
`prologueSlotAnyBody` (`handler/system_posts.go`).
