---
title: "When a Make Demands winner breaks an asset, whose tear is it on record, and who is it news to?"
checked: "Principle 9 (What the demander knows) and the Rulings entry of 2026-12-06 rule only who reads the secrets a stand-in's break or reveal uncovers (the preparer). They say nothing about whose name the tear is stored under or who it is news to. DECISIONS, The blue dot on changed assets, says a tear's actor is its breaker and never who clicked, but names no stand-in case. None of them settles either half."
---

The secrets a stand-in's break uncovers now go to the preparer, as ruled. Both halves of
the tear itself are unruled, so the build chose:

- **The stored `torn_by` is the preparer.** The tear belongs to the preparer's character in the
  story. (`marginalia.torn_by_id` is shown nowhere in the app today; it is the record.)
- **The tear is news to the preparer and not to the stand-in.** The preparer didn't choose it,
  so their blue dot lights for the torn note; the stand-in chose it, so theirs doesn't. The
  dot rule's "a tear is its breaker's" gets this one exception, and the code names who
  chose the tear separately from whose it is (`breaker` in `handler/asset_effects.go`).

If you'd rather the stand-in's tear be stored under the stand-in and be no news to the
preparer's retinue, only the secrets grant would stay moved. That is one line in
`breakerFor`.

**One case the build did not change, so your answer should settle it too.** Liaise's Things We
Share "break your peer", picked by a stand-in on the preparer's seat, already uses the seat
(`choice.PlayerID`) for everything: the secrets go to the seat's player, `torn_by` is the seat,
and the tear's news skips the seat's player (the preparer) rather than the stand-in who chose it.
If the answer above is "the tear is news to the preparer, not the stand-in", that path would
need the same split.
