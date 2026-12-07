---
title: "Liaise's update/break labels, and the who-can-read line under the Rumors hide box"
order: 309
---

Two wording changes, both settled by the owner on 2026-12-06 (private rulings and decisions
files). Nothing else changes: no server code, no logic.

## 1. Liaise: "Update partner's peer" / "Break partner's peer"

`frontend/src/lib/components/plans/liaise/ThingsWeShare.svelte:96–97` labels the two options
"Update a partner's peer" and "Break a partner's peer". Drop the "a", so they match their
siblings ("Look at partner's secrets", "Leverage partner's asset, bank a die"): "Update
partner's peer" and "Break partner's peer". "A partner's" hinted at more than one partner. Don't
use "your": a Make Demands winner reads these labels for the preparer's seat.

- `frontend/tests/e2e/clandestinely_liaise.spec.ts` clicks these labels at :435, :502 and :529.
  Update all three.
- Grep `frontend/src` and `frontend/tests` for any other "a partner's peer" (unit tests
  included) and update it. `frontend/src/lib/plans/buffets.ts:123–126` ("Update a peer", "Break
  a peer", "…any one of the partner's peers") is the Help panel's wording and stays as it is.

## 2. Spread Rumors: who can read the hidden source

The hide-the-source box in `frontend/src/lib/components/plans/rumors/AfterChoices.svelte`
(heading "What the Secret says", around :248) keeps its heading. Under the box, and above the
split hint (:258–265), add one faint line saying who can read the secret. Use the same class as
the split hint (`choices-note muted`), and the same words as the retinue's secret field
(`frontend/src/lib/components/RetinueView.svelte:927`):

- the actor hiding their own source, on a make or a mar: "Only you can read it. Whoever takes
  or breaks this asset learns it."
- a Make Demands winner hiding the preparer's source (`standingIn`, :100): "Only you and
  <preparer> can read it. Whoever takes or breaks this asset learns it.", with
  `<PlayerName {players} id={scene.shelterID} />` for the name, as Liaise's Secrets We Keep box
  does (`frontend/src/lib/components/plans/liaise/SecretsWeKeep.svelte:183–187`).
- not in a watcher's copy (`ctx.copy`): its "you" is the actor's, so hide it there, as the
  split hint already is.

Add a comment beside it: the owner ruled on 2026-12-06 that the box carries the retinue's
who-can-read line, because splitting the source only works if players know each piece is found
by taking or breaking its asset.

## Tests

- Extend `frontend/src/lib/components/plans/SpreadRumorsHideSource.test.ts` (added by #351).
  Its `renderHide` helper already takes `copy` and has stand-in and mar fixtures. Cover the plain
  line for the actor, on a make and on a mar, the "Only you and <name>" line for a stand-in, and
  no line in a copy. Show it failing before the change.
- `make check-fast`, then run `clandestinely_liaise.spec.ts` and `spread_rumors.spec.ts`
  against the worktree (`test-worktree`). The integration suite isn't needed: no Go changes.
- Screenshots at 375px, before and after: Liaise's Things We Share option chips, and the Rumors
  hide step with its new line, both as the preparer.

## Deploy

Wording only. No migration, no payload change.
