---
title: "Propose Duel: the stake cards you tap name their asset in italic"
order: 100
---

**Ruled 2026-12-01** on the private canvas, page `r18`, row 7 (`R18-70-A`); the private decisions file has it
under "Screen anatomy" → "The retinue as cards (round 18)".

**Why.** On the bouts screen (`plans/duel/BoutsPhase.svelte`, `remainingCell`), your own playable stakes are
`OptionCard`s with `title={v.name}`, so their names are upright, while the opponent's stakes and the played dice
beside them use `<AssetName>` and are italic. The owner ruled that an asset's name is upright only on the asset
card itself and on its own sheet title; a button that names an asset is italic like any other mention.

**Change.** Pass the stake card's title as a snippet rendering `<AssetName name={v.name} />` (`OptionCard`
already takes `title: string | Snippet`). Check whether the names-in-strings guards
(`namesInStrings*.test.ts`) need their list updated, and keep the picked card's colour rule working on the
italic name.

**Verify** at 375px, both duellists: a bout with your stakes to pick, one picked; the played dice row. Before/after
screenshots.

**Suggested model:** Haiku.
