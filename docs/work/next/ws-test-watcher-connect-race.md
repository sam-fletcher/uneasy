---
title: "Later: drop settleWatcher once connectTableWS waits for registration"
order: 153
---

**Start after PR #269 merges.** It makes `connectTableWS` wait for the `presence.snapshot` the hub sends
when it registers the client, which closes the connect race behind a one-off failure of
`TestTearOldMainCharacterMarginalia_TornElsewhereStillDestroysOnce` (a marker sent straight after the
dial was lost, "no marker after []"). The stale-row-advance PR (#268) keeps its own workaround so it does
not depend on #269.

- Delete `settleWatcher` in `handler/row_advance_stale_integration_test.go` and use `connectTableWS`
  directly in its tests.
- Check whether `connectWatcher` (the asset harness's helper, used by that Tear test) has the same gap;
  if it does, give it the same wait.

**Done when:** `settleWatcher` is gone and the suites that use `connectTableWS` and `connectWatcher` pass
20 runs in a row.

**Model:** Haiku, high.
