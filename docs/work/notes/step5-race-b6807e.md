# Step-5 calls at once: one commits; the rumors panel polls

Tracker item `step5-double-action-and-rumors-flake` (points 1 and 2). Point 3 (the stale
`broadcastRowState` comment) stays in the item file, waiting on `questions/resolve-retry-route.md`.

## What changed and why

**1. Two step-5 calls from the focus holder can no longer both write.** `prepare-plan` and
`refresh-assets` each passed the row-state gate on their own read, before either wrote, and
then each wrote. Only one's focus move won, so a turn could get two step-5 actions (two plans,
or a plan and a refresh). The gate is unchanged; what is new is what happens after it.

- New `commitStepFive` (`handler/turn.go`) runs the write and the focus move in one transaction.
  It first takes the game's row lock (`LockGameForTurnEnd`, `SELECT … FOR NO KEY UPDATE`: not
  `FOR UPDATE`, which would block every insert that references the game, through its KEY SHARE
  lock), then re-checks
  the phase, the holder and the row state under that lock. A second call waits for the first to
  commit, then is refused (409) with nothing written: no plan, no refresh, no log post, no
  broadcast. The conditional `MoveFocusPlayer` is the last check; zero rows rolls the write back.
- The post-commit part is unchanged in content and order. `autoPassFocus` is split: its
  post-move half is `finishFocusPass`, which step-5 calls now run after their commit. So the pass
  is still logged after the step's own post (`plan.prepared`), and the row advance still checks
  pending plans before any row-state broadcast (which auto-kicks a pending plan).
- Why a lock and not only the move: a plan still waiting on its delay reveal (Make War,
  Clandestinely Liaise) does not move the marker, so the move cannot tell two of them apart. The
  lock and the re-check can.
- `PreparePlan`'s write moved into `createPlanForTurn`, and its post-commit pass into
  `finishPrepareTurn`. Both only keep `PreparePlan` under the complexity limit (gocognit 40).

**2. `spread_rumors_open_blank.spec.ts`** read `/plans` once after the panel closed, and the panel
can close before the prepare POST lands. It now uses `expect.poll` on the same read.

## How it was verified

All against this worktree's own code. Private databases: `uneasy_claude_step5_race_b6807e`
(Go suites) and `uneasy_step5_race_e2e` (server on :8189). Scratch `origin/main` server on :8191,
its own database `uneasy_step5_main_e2e`. All servers stopped, scratch worktree removed.
The private databases are still there; drop them when the owner is done with them.

- **New tests go red on `main`.** `handler/step5_double_action_integration_test.go`, run on the
  unfixed code (HEAD 6632eec4, which is `origin/main`), 4 rounds each:
  - prepare + prepare: the calls were not refused; in each round one got 201 and the other got
    a 500 (`201, 500`). The 500's cause is not identified; the point is that the second call
    was not refused.
  - prepare + refresh: both succeeded (`201, 200`): two step-5 actions in one turn.
  - two make-war prepares: one 201 and one 500 (cause not identified, as above).
  Run with the fix: all 12 subtests pass (3 tests × 4 rounds).
- `TestAutoPassFocus_StaleHolderIsANoOp`, `TestPassFocus_ConcurrentCallsMoveTheMarkerOnce`,
  `TestStepFiveRoutes_*`, `TestKickoff_*`, `TestResolvePlan_*` pass in the full integration run.
- **`make check-fast`: passes** on the final code (its `golangci-lint --fix` and `go fix` ran; no
  further changes came out of them).
- **`make test-integration`: passes** on the final code, every package `ok` (run alone on the
  private database).
- **e2e, against this worktree's server:** `play_steps`, `plan_rows`, `scenes`, `spread_rumors*`
  (16 tests, `spread_rumors`, `spread_rumors_open_blank` and `spread_rumors_secret_draft`): 16 passed.
  Not run: the rest of the e2e suite.
- **`spread_rumors_open_blank`, repeats:**

  | Run | Before (`read once`) | After (`expect.poll`) | `main` (`read once`) |
  |---|---|---|---|
  | `--repeat-each=12 --workers=1` | 8 failed, 4 passed | **12 passed** | 6 failed, 6 passed |
  | `--repeat-each=12 --workers=6` (as briefed) | 9 failed, 3 passed | 2 failed, 10 passed | not run |

  At one worker the read race is real on `main` too, and the poll removes it. The six-worker
  numbers do not measure it: see the seed collision below.

## Behaviour changes to look at before merging

- A second step-5 call from the same holder is now a **409** (`the focus marker has already
  moved`, or the closed-state line). Before, it succeeded or produced a second plan. The UI
  never sends one.
- A step-5 call that loses the race now waits briefly for the first to commit (one row lock per
  game). Step-5 calls on the same game serialise.
- A pass after a plan no longer makes the intermediate `broadcastRowState` (the one before the
  counter-demand check). Clients still get the state from the pass's own row-state broadcast,
  after the pending check.
- `RefreshAssets`'s database failure message is now `could not refresh assets: …` through the
  generic error path, not the earlier `respondInternalErr` wording.
- `shakeUpLogAllowed` gained two entries (`autoPassFocus`, `commitStepFive`): both move the marker
  and reach `EmitFocusPassed` through `finishFocusPass`, which the per-function check cannot see.
- `docs/work/questions/pass-focus-only-after-scene.md` is unchanged. Nothing here changes which
  states may end a turn, only how two calls in one state are serialised.

## Deploy: what a tab mid-request sees

The server restarts; a request in flight when the old process stops is cut off. Its transaction
either committed (the plan and the marker moved together) or rolled back (neither), so the game
is never half-passed. If the process died after the commit but before the pass's log post and
row advance, the marker has moved and the row has not advanced; the new holder's turn-end runs
the advance (the same recovery as before this change). The tab's fetch fails (the "Failed to
fetch" banner, see the stale-tab memory); on reload it reads the committed state. An old tab that
sends a second step-5 call after the deploy sees the 409 line as an error, not a second plan.
No schema change (the lock is a query, not a migration), so no migration runs on deploy.

## Open questions for the owner

None new. `questions/pass-focus-only-after-scene.md` and `questions/resolve-retry-route.md` are
as they were.

## Noticed, not fixed

- **`/api/dev/seed` get-or-create race** (tracker item `e2e-parallel-seed-and-preroll-flake`). Accounts are looked up then created, so parallel e2e
  workers that seed the same usernames collide (`duplicate key … accounts_username_lower`). That
  is why the six-worker runs fail at seeding. It is a test-harness bug, not in the game, and it
  stops the six-worker config from measuring the rumors race. Not fixed here.
- **Two failures at the pre-roll** (tracker item `e2e-parallel-seed-and-preroll-flake`) in the six-worker after run: the "The rumor" field was not
  found within 5 s, after the plan poll had passed. Not investigated; not the read race.
- **Three test files are not gofmt-clean** (`plan_make_war_integration_test.go`,
  `push_notifications_integration_test.go`, `wait_state_integration_test.go`). This branch does
  not touch them.
- **The item's point 3** (the stale `broadcastRowState` comment) remains in
  `docs/work/next/step5-double-action-and-rumors-flake.md`.
