---
title: "A phone that wakes from watching a scene setup to setting one gets no scene idea"
order: 370
---

Occasional (one phone asleep), and small: ideas only inspire, so nothing is
blocked.

Carol watches alice set a scene, her phone sleeps through alice's turn and
bob's, and she wakes to her own scene setup with no SCENE IDEA and no reroll. A
reload brings both. Seen with a real socket cut.

**Cause.** The row state is `scene_setting` before and after, so
`MainEventView` keeps the same `SceneSetupForm` mounted while `readOnly` turns
false. The form asks for the ideas in `onMount`, which returned early for a
watcher.

**A fix to weigh.** Key the form by the turn in `MainEventView` (row and focus
player), so each turn mounts its own. That also drops the last player's ideas,
which the form keeps hidden to hold its height.
