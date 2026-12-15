---
title: "Find why the outsider's join line missed once in the full e2e run"
order: 322
---

[make_war.spec.ts](../../../frontend/tests/e2e/make_war.spec.ts), "cost of
battle: an outsider joins and pays in one tap, and the opponent who had paid pays
again", failed once in a full local run of all 485 specs on 2026-12-15: after
carol tapped Join, "Joining now is this row's cost of battle, paid against each
opponent: now bob." never showed within 5 seconds. It passed 3 of 3 alone, and
8 of 8 with `--repeat-each 8 --workers 4`, straight after.

It ran against a branch that seeds a war's panel from the page's list of wars
(`ctx.wars` in `MakeWarPanel.svelte`), so the panel may open on an older war than
its own read, and the line is worked out from that. Or it is load, as in
`e2e-roll-footer-list-failed-once`. The trace of the failed run is gone; a rerun
of the whole suite on a busy machine is the way to catch it.
