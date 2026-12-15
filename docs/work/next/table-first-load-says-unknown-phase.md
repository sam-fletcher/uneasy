---
title: "Don't say \"Unknown phase.\" under a table that failed to load"
order: 317
---

When a table's first load fails and there is no saved snapshot, the page shows
the error and, under it, "Unknown phase." in the play column: there is no game
yet, so no phase matches ([+page.svelte](../../../frontend/src/routes/table/[id]/+page.svelte),
the fallback of the phase switch). Seen at 375px with the session read made to
fail; any failed first load does it. The error alone says enough, and the page
fills in on the connection's next try.
