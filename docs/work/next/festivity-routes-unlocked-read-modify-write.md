---
title: "Host Festivity: guests act independently and every route saves the festivity blob unlocked"
order: 72
---

Found by the plan-write-races session (`notes/plan-write-races-02cd68.md`), by reading; not reproduced.

Host Festivity is phaseless: guests roll, choose, challenge and respond as they please, and each
route (`handler/plan_host_festivity.go`, `plan_host_festivity_routes.go`; the options routes in
`plan_host_festivity_options.go` already use a transaction) loads the plan's `resolution_data`, edits the
festivity state and saves it through `saveFestivity` with no row lock. Two guests acting at once lose one
of the two edits, and `saveFestivity` also recomputes the availability answers from the board each time,
so a stale save can put back answers that no longer match it.

**The fix:** the shape used for `join-council` (this session): `LockPlanForUpdate` at the top of one
transaction through `deps.InTx`, then `saveFestivity` on the transaction's queries (it already takes `q`),
broadcasts after the commit. `hfBlockOnActiveRoll` and the one-open-roll index are unaffected. This is the
largest of the unlocked plans (about a dozen routes), so it may want to land route by route.

**Done when:** an integration test fires two guests' routes at once and both edits stand; it fails on `main`.
