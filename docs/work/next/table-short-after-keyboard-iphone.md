---
title: "iPhone: the table stays half height after the keyboard closes"
order: 348
---

On the iOS 27.2 simulator in Safari, type in a field on Play (a festivity's rumor text), then close the keyboard
with its tick. The table page keeps the height it had above the keyboard: the panes' bar sits mid-screen with a
dead band under it. Scrolling doesn't recover it; a reload does.

No roll and no sheet is needed. Seen on the roll's sheet branch (2026-12-27); not checked on `main`, on a real
iPhone, or on Android. The shell is sized with `height: 100dvh` (`routes/+layout.svelte`, the
`body:has(main.full-bleed)` rule), which is where to look first. The app has no keyboard handling of its own.

Done when the page takes the whole screen again once the keyboard closes, seen on the simulator or a phone.
