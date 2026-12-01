---
title: "May a focus player pass the marker without playing their scene?"
checked: "Rulings read: PassFocus ends a turn and advances the row when nothing is pending, nothing on passing before a scene. Decisions read: pass-focus and resolve stay as recovery routes that override nobody. Rules overview read: sets scenes, prepares or refreshes, then passes. None says whether the scene may be skipped, so the call is open."
---

PR #182 opens `POST /tables/{id}/pass-focus` from one row state only, `post_scene_action` (the
scene is over, the focus player owes only the pass). So a raw call from `scene_setting` (no scene
yet) or `scene_active` (a scene still running) is now refused with 409. The UI never calls the
route, and the automatic pass after prepare-plan or refresh-assets already runs only after a
scene, so nothing players do has changed.

Is that right, or should the pass also open from `scene_setting`, so a focus player who can't or
won't set a scene can still end their turn? Allowing it is one line in `passFocusOpenStates`
(`handler/turn.go`). Keeping it shut means a turn is always scene, then step 5, then pass.

Update: `prepare-plan` and `refresh-assets` now open from the same list and no other (they end
the turn too, so a raw call from `scene_setting` could skip the scene as well). So the question
covers all three: allowing a pass without a scene means adding `scene_setting` to
`passFocusOpenStates`, which opens all three routes at once.
