---
title: "A repeated main-character swap request posts a second 'main character' line"
order: 130
---

Found while building the retinue's pick-then-commit swap (`docs/work/notes/asset-card-37c98b.md`).
`PUT /api/assets/{id}` with `is_main_character: true` does not refuse a repeat of itself. (Re-asserting a
main character the asset already is stays a 200 no-op in the replacement gate since #219, so nothing
refuses it, and nothing skips the log either.) It is safe
on the tear: after the first request the old main character has lost its flag and the target holds it,
so the second finds nobody to break and tears nothing (`TestMainCharacterSwap_RepeatedRequestTearsOnce`
pins that). But the second request still runs `EmitMainCharacterChanged`, so the log gets the "main
character" line twice.

Two requests that truly overlap are the rest of it: both can read the old main character before either
clears the flag, and `tearOldMainCharacterMarginalia` ignores the row count `TearMarginalia` returns, so
the loser logs and broadcasts a tear that did not happen (the note is torn once either way).

Fix on the server: return early (no effects, no post) when the target already is the main character, and
check the rows affected by the tear. The retinue's button is disabled while a request is in flight, so
a double tap in one tab already sends one request; this is for a second tab or a retry.
