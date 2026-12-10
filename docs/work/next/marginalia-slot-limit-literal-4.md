---
title: "The four-note marginalia limit is still a bare 4 in some places"
order: 330
---

The limit is `MaxMarginalia` (Go, `game/prologue_marginalia_cap.go`) and
`MAX_MARGINALIA` (TS, `frontend/src/lib/prologue/marginaliaCap.ts`). Two
places had a literal 4 and now use the TS constant: `ShakeUpView.svelte`
(a peer's free slot for a new title) and `assetRisk.ts` (needlessly at
risk). Four other places still hard-code the same four slots:

- `game/main_character.go:88`: `if pos < 1 || pos > 4`, a marginalia
  position check.
- `handler/assets_marginalia.go:181`: `if err != nil || pos < 1 || pos > 4`,
  the same check for the add-note endpoint.
- `handler/assets_marginalia.go:97`: a comment says "max 4 total".
- `handler/assets.go` and `handler/shake_up_effects.go`: comments say "all 4
  gone" or "positions 1–4". Prose only, so leave them unless the limit moves.

The four in the code are positions, not counts, so the fix is to name the
range with the Go constant, and check that no caller relies on a count of
four. Touches `handler/` and `game/main_character.go`, which the Prologue
rounds PR did not change.
