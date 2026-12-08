# Hand-over: tighten the board log guard

Branch `claude/modest-feistel-a9195c`. Test code only, plus one doc paragraph.

## What changed and why

Two follow-ups to the runtime log guard, as two commits.

**1. The post must match the change** ([handler/log_coverage_board_integration_test.go](../../../handler/log_coverage_board_integration_test.go)).
Before, any new system post for the game excused a board change, so a missing
asset post could hide behind `plan.resolving`, `row.advanced` or `phase.changed`
from the same request. Now `boardKindPosts` maps each kind of change the
snapshot sees (asset, marginalia, secret, ranking, law, rumor, Shake-Up tokens
and spends, plan tokens, banked dice) to the `system_code`s that may account
for it, and a kind with no matching new post fails. The failure names the kind,
the change, the posts that would do, and the posts that were written.

- A pattern is an exact code, a family (`shake_up.*`, `ranking.*`, `prologue.*`)
  or `plan.<type>`: a plan's own outcome post (`plan.make_war`,
  `plan.spread_rumors`, …), which narrates what the plan did to the board. A plan's
  bookkeeping posts (`plan.prepared`, `resolving`, `resolved.make/mar`, the bare
  `resolved` of a fizzled plan, `cancelled`, `finale_collapse`) never count, except that `plan.prepared` and
  `plan.cancelled` account for a plan token.
- I built the map from the emitters in `system_posts.go`, then traced which
  codes actually accompany each kind over a whole suite run (about 1,800
  board-changing requests) and started strict: only what the run showed and the
  emitters justify. The whole handler suite passed with no gaps.
- `asset.leveraged` / `asset.refreshed` are not in the asset entry: `is_leveraged`
  isn't in the snapshot, so they can never account for a change it can see.
- `ranking` accepts `prologue.track_ranked` only, not `prologue.closing_entered`:
  the run showed `closing_entered` only ever beside a `track_ranked`, and it
  marks the phase, not a rank. The posts counted are bounded by the second
  snapshot, so one written after it can't excuse a change.
- Judgment calls to look at: `shake_up.committed` accounts for asset, marginalia
  and ranking changes (a Shake-Up spend narrates its concrete effect in one post,
  per the comment above its emitters); `asset.created` accounts for marginalia
  (a new asset is born with its opening notes); `plan.<type>` is deliberately
  generous, since it is the one post that plan writes for everything it did.

**2. The direct-call effect tests are guarded.** `guardEffect(t, name, fn)`
brackets a helper call with the same snapshots and the same rule as
`serveGuarded`; both call one `guardBoard`, so the logic exists once. The three
files use thin wrappers (`applyShakeUpEffectGuarded`,
`maybeAdvanceShakeUpCategoryGuarded`, `breakAssetGuarded`,
`resolvePlanGuarded`), so only the effect is bracketed, not the fixture setup.

- One allow-list entry, `EFFECT breakAsset` (marginalia only): the helper tears
  the marginalia and posts only the destruction; `marginalia.torn` is each
  caller's post, worded for its own plan or spend. Bare, as
  `TestBreakAsset_TearPathUnchanged` calls it, the tear has no post. The request
  guard covers every real caller, so this is not a product gap.
- **No product gaps found, so no new `next/` items or questions.**

Also: `TestBoardGuardCatchesASilentChange` now covers the old hole (bookkeeping
and wrong-kind posts fail; a plan's narration passes);
`TestBoardKindPostsAreWellFormed` keeps the map and the snapshot in step. One
paragraph in `docs/DEVELOPMENT.md` updated. Deleted
`docs/work/next/log-guard-followups.md`.

## How it was verified

Against this worktree's code, on a private database:

- `make check-fast` passes.
- `make test-integration` passes (all packages; handler about 110–140 s, no
  slower than before).
- **Kind-matching bites:** in `emitAssetDestruction` (`asset_effects.go`) I
  dropped the `asset.destroyed` post. The request still wrote `marginalia.torn`,
  so the old guard would have passed it; the new one failed
  `TestAssetNews_TearAndTheSecretItTeaches` and `TestChatLog_MarginaliaTornByRival` with
  `POST /api/dev/tear-marginalia (HTTP 200) changed game 1's board without a post
  that accounts for it: asset change needs one of asset.created, asset.destroyed, … 
  Posts it wrote: marginalia.torn`. Restored.
- **Direct-call guard bites, with the wrong code:** I made `EmitShakeUpCommitted` write
  `shake_up.abandoned`. `TestShakeUpBumpRank_SwapsWithDisplaced` failed with
  `EFFECT applyShakeUpEffect bump_knowledge changed game 1's board without a post
  that accounts for it: ranking change needs one of ranking.*, prologue.*,
  shake_up.committed … Posts it wrote: shake_up.abandoned`. Restored. Before this
  change that test never reached the guard.
- **Fizzled `plan.resolved` bites:** with the bare `plan.resolved` off `planBookkeeping`,
  `TestBoardGuardCatchesASilentChange` fails (`plan.resolved must not account for a
  destroyed asset`), so the self-test pins it. Restored.
- Not run: e2e (no frontend or server code changed).
- `make test-integration` first failed on `cmd/server` (`TestFrontendWarmsOnlyForCookiedIndex`)
  only because a fresh worktree has no built frontend in `cmd/server/frontend_dist`;
  `make check-fast` builds it and it passes after.

## Behaviour changes to look at before merging

None in the app. The guard is stricter: a new code that narrates a board change
must be added to `boardKindPosts`, and the failure message says so.

## Open questions for the owner

None.

## Noticed, not fixed

- **The guard still skips other direct-call sites**: `shake_up_reaction_gate_integration_test.go`
  (~428, 478, 484, 485), `shake_up_rolls_integration_test.go` (~401, 466),
  `plan_host_festivity_availability` (~243) and `plan_host_festivity_writers` (~253)
  call helpers bare. Not in this item's three files.
- **A kind-level post covers every change of that kind in the request.** An
  `asset.created` for asset A (or one `shake_up.committed`) also excuses a silent
  change to a different asset B in the same request. The guard matches kinds, not rows.
- `plan.<type>` also covers re-aim narration (`plan_reaim.go:117` writes
  `"plan."+planType`), which is a plan's own post, not bookkeeping.
- The `plan.<type>` pattern is wide on purpose (it accepts any per-plan outcome
  post for any plan-driven kind). A plan whose narration forgets one of two
  things it did still passes; splitting it per plan type would need a per-plan
  table and isn't worth it yet.
