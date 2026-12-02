---
title: "Later: a focus pass can advance the row from a stale read"
order: 150
---

Found by the e2e-seed-flake session (`notes/e2e-seed-flake-725cc7.md`, "Noticed, not fixed").

`finishFocusPass` (`handler/turn.go`) runs after the pass's transaction has committed. It checks for
pending plans on `game.CurrentRow` as read *before* that transaction, then `advanceRowInner` calls
`AdvanceRow`, which adds one to whatever row the database holds *now*. If the row moved in between, the
pass advances a second time, past a row whose plans never resolved.

Only the dev `advance-row` route can move the row in that gap today: a real second actor learns it's
their turn from the focus broadcast that this same tail sends. So no player can hit it, and the spec that
did (`spread_rumors_open_blank`) now waits for the prepare response instead.

**The fix the session suggested:** make the advance conditional on the row the checks were made against
(`UPDATE … WHERE id = $1 AND current_row = $2 RETURNING current_row`), and treat no row returned as
"someone else advanced it; do nothing". `advanceRowInner` has other callers (the dev route, the endgame
vote's resolution, any others a grep turns up), so decide per caller whether it passes an expected row
or keeps the unconditional advance.

**Done when:** an integration test that moves the row between the pass's commit and its tail fails on
`main` and passes, with the row advanced exactly once.

**Model:** Sonnet, high (a change to how the row advances, across several callers).
