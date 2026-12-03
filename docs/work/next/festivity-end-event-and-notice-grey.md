---
title: "Watcher copies: End the event below the copy, and a notice's words go grey"
order: 63
---

Two edges of round 16's watcher copies, ruled 2026-12-02.

- **Host Festivity's "End the event"** is the host's own optional move, like Decree's "End the debate":
  drawn below the copy under its own sub-heading, and only once the server would accept it. Today it sits
  in the step's body, disabled until the event can end (`HostFestivityPanel.svelte`, around the
  `endable` check). The host's earned makes are already there. The sub-heading's words are still an open
  question (`questions/watcher-copy-own-move-heading.md`): keep today's until it is answered.
- **A notice inside a copy:** its words go grey with the rest of the step, and its mark keeps its colour.
  The one live case is the preparation page's Explosive Finale notice (`PlanPanel.svelte`,
  `finale-warning-head`), whose orange words stay orange today.

**Files:** `plans/HostFestivityPanel.svelte`, `PlanPanel.svelte`, the watcher-copy CSS.

**Model:** Haiku for the notice; the End-the-event move needs the server's endable state, so Sonnet if
it is done with it.
