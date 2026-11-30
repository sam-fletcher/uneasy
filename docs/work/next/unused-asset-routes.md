---
title: "Server: remove the three asset routes nobody calls"
order: 66
---

From the round-13 design board (private canvas page `r13`, `R13-30-dead-code`; the private
decisions file, "Screen anatomy" → "Out-of-turn actions", 2026-11-30). Can start now.

`POST /tables/{id}/assets` (`CreateAsset`), `POST /assets/{assetId}/leverage` (`LeverageAsset`)
and `POST /assets/{assetId}/refresh` (`RefreshAsset`) in `cmd/server/main.go`. The app never calls
them, and each lets a player create, leverage or refresh an asset at any moment, outside any plan.

Tests use the first two as fixtures: the e2e helpers for chat, Clandestinely Liaise, Exchange
Courtiers, Host Festivity and Propose Duel, `plan_rows.spec.ts`, `retinue_pieces.spec.ts`, and the
integration tests `assets_chat_log_integration_test.go` and `length_caps_integration_test.go`.
Move them to `/api/dev/*` routes (dev-only, like the rest), then delete the three handlers and
their routes.

**Model:** Haiku at high effort: settled, and mostly moving and deleting.
