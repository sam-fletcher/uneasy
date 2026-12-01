---
title: "Stale comment in row_state.go on broadcastRowState (retry via /resolve)"
order: 77
---

Left over from the prepare-plan and refresh-assets gate (hand-over note `gates-and-races-b21d3a`).
Points 1 and 2 (two step-5 calls at once; the `spread_rumors_open_blank` read-before-write race)
are done on branch `claude/step5-race-b6807e`; its hand-over note is `docs/work/notes/step5-race-b6807e.md`.

1. **Stale comment in `handler/row_state.go`** on `broadcastRowState`: it says clients can retry a
   failed kickoff via `/resolve`, which they cannot. Fix it once
   `questions/resolve-retry-route.md` is answered.
