# Dead "not ended by this" wording for a declined counter-propaganda

## What changed and why

Deleted the three pieces the item named, and nothing else:

- `handler/system_posts.go`, `counterParentLine`: the branch that said "The Spread Propaganda it
  answered is not ended by this." when the parent was still `resolving`. The function now checks only
  that the parent exists and returns "…has already ended."
- `frontend/src/lib/components/plans/propaganda/PreRoll.svelte`: the `parentStatus === 'resolving'`
  arm of the decline note. A still-resolving parent now gets the plain "Declining ends this
  counter-propaganda with no effect." line, the same as an unknown parent.
- `frontend/src/lib/components/plans/EndsNote.test.ts`: the test that drew the "carries on" wording.
  The "has already ended" test and the "parent not known" test stay.

Deleted `docs/work/next/dead-counter-declined-branch.md`.

## Why the case is unreachable (checked before deleting)

A counter-propaganda opens only once its parent owes no step, and the parent is then already resolved:

- The counter is created in `applyCoOpt` (`handler/plan_spread_propaganda.go`, the `CreatePlan` at
  about line 594), called from `spHandler.ApplyChoice` when the mar pick `counter_prop` commits.
- Its decline and cast are gated by `spCounterWaitsOnParent` (`handler/plan_spread_propaganda.go`,
  about line 1173). That refuses while `spOwedStepActor` on the parent is non-zero.
- Spread Propaganda sets `AutoCompleteAfterChoice` to true (`handler/plan_spread_propaganda.go`,
  about line 379). `maybeAutoComplete` in the choice route (`handler/plan_resolution.go`, about line
  308) therefore finalises the parent in the same request, when nothing is owed. When a step is
  owed, every extra route is `withAutoComplete`-wrapped (`handler/plan_spread_propaganda.go`, about
  line 362), so the last route to clear the debt finalises it.
- Result: a parent with no owed step is `resolving` only if that auto-complete call failed after its
  route had already returned success (its error is logged, not returned). No game action reaches that
  state. The decline handler's own comment (`handler/plan_spread_propaganda.go`, about line 1082)
  states the same invariant.

The existing integration test `TestPlanResolvedPost_CounterDeclined_ParentAlreadyEnded`
(`handler/plan_aftermath_integration_test.go`, about line 303) already asserts the "already ended"
wording and that "not ended by this" is absent.

## How it was verified

- `make check-fast` on this branch: exit 0. Vitest 148 files / 2996 tests passed; svelte-check 0 errors
  and 0 warnings across 925 files; the guard and tracker checks passed.
- `make test-integration` on a fresh private database (`uneasy_claude_dead_counter_branch_cba241`):
  exit 0, every package `ok`. The handler package took about 170 s on the clean run.
- **Flake to know about:** two earlier integration runs on this same private database failed in the
  handler package. Both hit `deadlock detected` during a `TRUNCATE` in the harness, which cascaded
  into most of the package failing. Two clean reruns on fresh databases passed, and a run of `main`
  at 623b6220 also passed. I did not identify the cause. The change here only deletes code, so I
  don't think it is responsible, but a reviewer should expect the possibility of a rerun.
- e2e `spread_propaganda.spec.ts` (9 tests) against this branch's own server on port 8192: 9 passed.
- No screenshots: the deleted wording can no longer show.

## Behaviour changes to look at before merging

None for players in normal play. The only visible change is the decline note for a counter whose
parent is still `resolving`, which can no longer occur in normal play. It now reads the plain
ending line.

## Open questions for the owner

None.

## Noticed, not fixed

- The one reachable gap: if `autoCompleteIfDone` or `maybeAutoComplete` fails after a successful
  route, the parent stays `resolving` with nothing owed, and the counter can then be declined. The
  server logs that error and the route has already returned success. The deleted branch used to
  word that state as "not ended by this"; the line now says "has already ended", which is the
  parent's state in every reachable game flow. Whether a swallowed auto-complete error should
  surface differently is a separate question.
- `docs/work/notes/one-step-at-a-time-4f6bb1.md` lists this wording under "Noticed, not fixed". It is
  that session's note and was left as it is.
