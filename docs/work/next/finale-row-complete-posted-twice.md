---
title: "Later: two concurrent finale row-13 runs can post finale.row_complete twice"
order: 151
---

Found by the stale-row-advance session (`notes/stale-row-advance-a679d2.md`).

`finaleTerminalAdvance` (`handler/finale.go`) posts `finale.row_complete` and *then* advances the row
into the Shake-Up. The post comes first on purpose: it must read before the Shake-Up's own boundary
post and can still anchor to row 13 (`logRow` drops the anchor at 14). Two concurrent runs (two
`broadcastRowState` calls on a finished row 13) both pass the checks and both post. Since #268 only
one of them advances (the advance is conditional on the row read), so the row is right, but the line
can appear twice.

**Fix to consider:** claim the advance before posting. `advanceRowFromRead` would take a hook that
runs after its conditional update succeeds and before the Shake-Up hand-off, and the finale's post
moves into it; a lost run then posts nothing.

**Done when:** an integration test running two finale terminal advances at once on a fresh game each
round sees one `finale.row_complete` post, and it fails on `main`.

**Model:** Sonnet, high (touches the shared advance function).
