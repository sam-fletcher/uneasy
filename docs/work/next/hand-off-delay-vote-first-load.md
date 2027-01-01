---
title: "Opening the table on a delay vote still builds it in pieces"
order: 322
---

A tab already on the table gets a delay vote whole, live or on waking. Opening the table during one does not
(seen in a browser on 2026-12-31, with the wars and the panel's code slowed; a war's vote and a Clandestinely
Liaise's):

- **A first load** (a new tab, a reload): "Loading…", then the heading over "Loading…", then at a war's vote
  the heading alone, then the vote. The view that reads ahead (`useReadAhead` in `MainEventView.svelte`) is not
  mounted yet when the first load runs.
- **Back to a war's vote inside the app** (to the profile and back): the heading alone, then the vote. The
  saved copy (`lib/sync/pageCache.ts`) holds no wars, and a vote already on screen is read for by nobody
  (`lib/sync/stepReadAhead.ts`). A liaison's is drawn whole.

A war's cost of battle is read ahead the same way, so check what a first load into one draws. Not checked.
