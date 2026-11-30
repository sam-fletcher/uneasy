---
title: "Server: delete the duel's clean-up after a destroyed stake, once both out-of-turn gates land"
order: 67
---

From the round-13 design board (private canvas page `r13`, `R13-30-dead-code`; the private
decisions file, "Screen anatomy" → "Out-of-turn actions", 2026-11-30).

**Start only after both gate builds have merged:** `next/war-join-in-cost-step.md` and
`next/main-character-swap-window.md`. With a war joined only in the cost of battle and a main
character changed only in a scene or the plan step, no asset can be destroyed while a duel's take
waits.

- Delete `settleDuelClaimsAfterDestroy`, its query `ListResolvingDuelPlansStakingAsset`
  (`make sqlc`), and its two calls (`asset_effects.go`, `assets_main_character.go`).
- **Keep** the destroyed-stake filter in `pduelClaimable`, a one-line net like Spread Rumors'
  stale-take check, and `repointScenePeerToNewMainCharacter`: a swap in a scene is now the normal
  case.

**Model:** Haiku at high effort: settled, and deletion.
