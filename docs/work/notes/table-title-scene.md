# Table title: Asset Creation and Scene

## What changed and why

- The Prologue's first stage reads "Prologue · Asset Creation" in the title
  bar, the profile list and the bell label. It read "Prologue · Choosing".
  Internal names (the wait kind, the playbook files) keep their old words.
- A Main Event row reads "Row N · Scene" whenever the row state is
  `scene_setting` or `scene_active`: a turn-scene being set up or played out,
  **a plan's follow-scene included** (owner's ruling, 2026-12-07, "Screens
  outside a plan" in the private decisions file).
- The plan's name holds only while the plan resolves. The row state is never
  a scene kind then (`planResolvingGate`, ComputeRowState step 4, runs above
  every scene kind, plan-scenes included), so a scene inside a resolving plan
  can never take its place. In the post-scene step the title names the row's
  plan again, as `titlePlan` already did.
- The server decides the flag (`title_scene`), as it decides the plan name
  (`title_plan_type`). It travels on the row state, the wait state and the
  profile list, so the title bar and the profile row cannot disagree.
  `titleScene(kind)` is one comparison; `titlePlan` is unchanged from `main`.
- History: the first build kept the plan's name through its follow-scene and
  needed a second result from `titlePlan` to say so. The owner rejected that
  reading, and the plumbing went with it.

## How it was verified

- `make check-fast`, the integration suite on a private database, and the
  e2e specs that read the title, against this worktree's own server: see the
  PR body for the list and the results.
- New tests, each shown failing against a deliberately wrong build:
  `TestTitleScene` and `TestTitleScene_FollowScene` (unit),
  `TestTitleScene_ResolvingPlanNeverSaysScene` (a Clandestinely Liaise's
  plan-scene is open and the plan resolving: `title_scene` false on the row
  state and the profile list; then true for the follow-scene),
  `title_scene` assertions in `TestListMyTablesTitleFields_EveryPhase` and
  `TestTitlePlan_TwoPlansOnARow_FollowsTheFollowScene`.
  Rejected-reading mutation (follow-scene keeps the plan's name): four
  integration tests fail. Scene-check-above-the-gate mutation (any open
  scene says Scene): the resolving-plan test fails.
- 375px before/after screenshots are in the PR body.

## Behaviour changes worth a look

- Titles change mid-game for tables already in play: the Prologue's first
  stage is renamed, and Main Event rows in a scene show "Scene".
- Across one plan, the title reads: plan name while it resolves; "Scene"
  through its follow-scene; the plan name again in the post-scene step.
- The e2e checks in `connection_notice.spec.ts` that read a freshly seeded
  row now expect the exact `Row 1 · Scene` / `Row 2 · Scene`.
- The change is additive on the wire: `title_scene` is a new optional field.
  A tab left open across the redeploy reads it as absent, which means false,
  so it shows the plan name as before.

## Open questions

None. The follow-scene question this PR first filed is answered and its file
deleted.

## Noticed, not fixed

- The title's fallbacks ("Main Event" before row 1, a bare "Shake-Up", the raw
  name of an unknown phase) were never ruled. Left as they were.
