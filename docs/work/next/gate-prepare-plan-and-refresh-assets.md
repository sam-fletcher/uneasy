---
title: "Server: gate prepare-plan and refresh-assets on row state, as an allowlist"
order: 66
---

Found while gating `/resolve` and `/pass-focus` (the hand-over note `gate-resolve-pass-focus-743627`
has the shape). Both routes finish the focus player's step-5 turn: they commit, then call
`autoPassFocus`, which moves the marker and may advance the row. Reading them, neither asks
`ComputeRowState` anything: `PreparePlan` and `RefreshAssets` check the phase, that the caller
holds focus, and the delay-reveal hold, nothing more. So a raw call from the focus player while
a plan is resolving, or before the turn's scene, can pass the focus and reach the same row
advance the `/pass-focus` gate now closes. The UI offers neither button outside
`post_scene_action`.

Not verified by a failing test yet; start by writing one (a raw POST in `plan_resolving`,
`scene_setting`, and `scene_active`, asserting 409). Then gate both on `passFocusOpenStates`
(`handler/turn.go`), the same allowlist `/pass-focus` uses.

Expect callers to need a scene first, as the `/pass-focus` change needed. `cmd/plandriver`
(`prepare-plan` from a seeded game) and any e2e spec that prepares straight from a seed call these
routes with no scene run; find every one before gating, because a gate that breaks the plan-testing
tools is a regression.

**Model:** Sonnet.
