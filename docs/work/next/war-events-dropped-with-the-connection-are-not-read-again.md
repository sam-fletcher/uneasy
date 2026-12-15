---
title: "War events dropped with the connection are not read again when the row has not moved"
order: 344
---

Found reviewing #506. `MainEventView.svelte` reads the wars when the row changes
(`lastWarsRow`) and on a war event (`useWindowEvents(WAR_EVENTS)`). A socket that was away replays
no events, and the page's resync reads the wars only when the new row state needs them
(`warsDraw`), so a tab that wakes with the row unmoved, and a payment or a join missed, keeps a stale
list: the war band and the sheet can show the old costs until the next event. The war panel itself
re-reads on a resync after #510 (`TABLE_RESYNCED`), the page's list does not.

Checked against the code: the effect's own comment says it is guarded on the row value so that a
reconnect does not re-read, and nothing else subscribes to the resync.

Likely fix: the page's resync (`loadGameState`, `wasLoaded`) tells `MainEventView` to read the wars,
as it does the panel (`announceResync`), with the same hand-off rules as any other read of them.
