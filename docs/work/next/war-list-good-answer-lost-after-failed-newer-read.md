---
title: "A good list of wars is dropped when a newer read of the wars failed first"
order: 342
---

Found reviewing #506. `inSendOrder` (`lib/handOff.ts`) counts a failed read's answer as applied
(its comment says so on purpose: a failed list must empty the band), so an older read that
answers well AFTER a newer one failed is dropped whole. In `MainEventView.svelte` (`refreshWars`)
a failed read assigns only `wars = []`, not `gateWars`, so the war's panel is the one thing the
good answer would have brought. The reviewer saw the war still blank 13 s later with 4 of 5 list
reads failing.

Checked against the code: `refreshWars` and the `useReadAhead` handler both take a ticket from
the same `warReads`, and the failure path calls `landRead` with its own ticket, so the later
failure raises `applied` over the earlier success. To reproduce, fail the second `/wars` read and
slow the first.

Likely fix: a failed read lands its own part (`wars = []`, which only the band reads) but does not
raise `applied` for the `gateWars` write, or `gateWars` keeps its own newest-landed ticket.
