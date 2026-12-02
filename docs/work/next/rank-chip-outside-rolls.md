---
title: "Difficulty without “status”: the rank chip outside a roll, and the last of the word"
order: 64
after: next/difficulty-piece.md
---

The second half of the round-20 ruling (2026-12-02, private canvas page `r20`, row 9; private
decisions file, "Difficulty without status"). The rank chip that `difficulty-piece` builds (the
player's shape, the track's code, the rank: `◆ EST 2`) is the one way to show a player's rank,
outside a roll too. "Status" leaves the UI entirely.

- **The Retinue's rank strip** (`RetinueView.svelte`, the `rank-strip` section and `statusFromRank`)
  becomes three chips in the sheet's player's colour (◆ POW 3, ◆ KNO 2, ◆ EST 3) in place of Rank and
  Status for each track (board `R20-96-retinue`). `shared/rankStrip.css` is also drawn in Help; see
  below.
- **The duel's stake limit** (`duel/SetupPhase.svelte`, "esteem allows M"): "Your ◆ EST 2 lets you
  stake up to 5 assets.", with the chip inline (board `R20-97-stakes`). The cap itself, and the
  server's check, are unchanged. `ProposeDuelPanel.svelte`'s `statusOf` falls back to 0 when the rank
  hasn't loaded; keep the client from showing a cap the server would refuse.
- **Shake-Up** (`ShakeUpView.svelte`): "Players take turns in reverse rank, lowest status first."
  becomes rank wording ("lowest-ranked first").
- **Help → Rankings** (`HelpContent.svelte`): the example strip and its caption about Rank and
  Status. `help-panel-polish` owns that tab's redesign; whichever lands second makes sure no
  "status" survives there, and the example uses the chip.
- Finish with a search of the frontend for user-facing "status" (not HTTP, plan or presence status).

**Model:** Haiku. Display only; the chip already exists by then.
