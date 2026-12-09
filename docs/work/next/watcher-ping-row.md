---
title: "\"Ping me when it's my move ›\" above a watcher's copy, for a device that won't get a push"
order: 41
after: next/watcher-copy-fade.md
---

The watching-and-handing-off board (2026-12-08; private design canvas, page `p1`, artboard `WH1-44`, the
row alone without the sentence above it) adds one row, and the owner wants no other new words around a copy.

- **What:** a tappable row with the arrow, worded "Ping me when it's my move", the same shape as the
  retinue's "Reminders are off. Enable in your Profile ›" (`RetinueView`, `tapRow.css`, `RowMark`). No
  warning mark and no orange: it's an offer, not a fault.
- **Where:** the first line of the play area, above the who-line, outside the copy. Never faded
  (`watcher-copy-fade`).
- **When:** whenever the viewer sees a copy, in every phase, and this device won't get a push: push off
  or blocked. Hidden when push is on, and where the browser can't do push at all.
- **Tap:** opens the Profile's Notifications section (`/profile#notifications`), which already handles
  every state, including the steps to unblock a blocked browser. It does not fire the browser's
  permission prompt itself (the owner's call).

Verify at 375px as a watcher with push off, blocked and on, and that the row is gone on your own move.
