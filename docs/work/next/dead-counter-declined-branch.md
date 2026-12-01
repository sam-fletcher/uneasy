---
title: "Remove the dead 'not ended by this' wording for a declined counter-propaganda"
order: 66
---

Counter-propaganda now opens only once its parent Spread Propaganda has finished its own steps, so a
decline can no longer come while the parent is still resolving. Three places still handle that case:

- `counterParentLine` in `handler/system_posts.go`: the "The Spread Propaganda it answered is not ended
  by this." branch.
- `frontend/src/lib/components/plans/propaganda/PreRoll.svelte`: the `scene.parentStatus === 'resolving'`
  wording of the decline note.
- `frontend/src/lib/components/plans/EndsNote.test.ts`: the test that draws that wording.

Left alone in the PR that made it dead because another piece was tidying `propaganda/`. Delete the
branches and the test, and keep the "has already ended" line.
