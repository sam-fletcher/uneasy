# Chronicle Histories: announce a mar when the dice land

Branch `claude/chronicle-mar-announced-1f0463`. Ruled 2026-12-02: a made
Chronicle posted a line when the dice landed and a marred one posted nothing.
The mar now posts an opening line too.

## What changed and why

- **`handler/plan_chronicle_histories.go`**: `ApplyChoice`'s mar branch now posts
  one line, `Chronicle Histories marred — every player now chooses one option.`,
  through a new `chLogMar` helper. It sits where the make's `chLogSuccess` already
  sits, after the once-only gate that sets `MarActive`. That gate is the guard
  for a repeated landing: a second call returns before reaching the line, the same
  way the make's `MakeBudget != 0` check guards its line. The line names no one and
  says nothing of "shapes the scene", since nobody shapes a mar.
- **The mar choices take no narration field.** Checked: `mar-choice` reads only
  `choice`, `asset_id` and `marginalia_id`, and nothing else stores narration for it.
  None was added.
- **No `afterCommit`.** The dice-landing path is not inside a transaction:
  `SetReady` → `maybeAutoResolve` → `finalizeRoll` → `applyAutoChoiceOnRoll` →
  `ApplyChoice` all run on the plain queries. The make's line is posted there
  too, so the mar follows the make's placement exactly.
- **Tests** (`handler/plan_chronicle_histories_integration_test.go`), four new:
  - `TestChronicleHistories_Mar_PostsItsOpeningLineWhenTheDiceLand`: one line, the
    right words, no "shapes the scene".
  - `TestChronicleHistories_Mar_OpeningLineIsPostedOnce`: a second landing via
    `applyAutoChoiceOnRoll` posts nothing more.
  - `TestChronicleHistories_Make_OpeningLineUnchanged`: the make's line still reads
    as before and is posted once.
  - `TestChronicleHistories_Mar_DiceLandingPassesBoardGuard`: the landing runs
    inside `serveGuarded`, and the new post is accepted.

## How it was verified

Against this worktree's code, on a private database (`uneasy_claude_chronicle_mar_announced_1f0463`):

- `make check-fast`: passed (Go unit, svelte-check 0 errors, Vitest 155 files /
  3098 tests, hook and tracker checks).
- Prove-it-bites: with the `chLogMar` call disabled, the three mar tests and the
  guarded test fail; the make test passes both ways, as it should. Restored
  after.
- Full integration suite (`go test -tags=integration -count=1 -p 1 ./...`,
  against the private database): every package passes. The `handler` package
  takes about nine minutes and hit `make test-integration`'s default ten-minute
  `go test` timeout on the first run, so it was rerun with `-timeout 40m`, and
  passed (553s). Not run through `make test-integration` itself.
- The Chronicle Histories integration tests (all of them) passed on their own
  before the full run.
- e2e: `frontend/tests/e2e/chronicle_histories.spec.ts`, 19 of 19, against the
  worktree's own server on port 8192 with a separate private database
  (`uneasy_claude_chronicle_e2e`). Not run against `main`.
- 375px: a dev game (`plandriver setup chronicle_histories`, cast, `force mar`)
  on the worktree server. Screenshots of the Chat tab as the preparer and as a
  bystander both show the line after "rolled 1 vs difficulty 2 → Mar". The shots
  are attached to the PR and are not in the repo.

Not run against this code: the other e2e specs, since none touch Chronicle
Histories. The concurrent case below was not exercised.

## Behaviour changes to look at before merging

- Every marred Chronicle Histories now posts one new action-log line when the
  dice land (system code `plan.chronicle_histories`, important severity). Logs
  for games already in progress will gain it only for rolls that land after the
  deploy.
- No stored state changes. `resolution_data` gains nothing new.

## Open questions for the owner

None.

## Noticed, not fixed

- **`make test-integration` can time out on `handler`.** The package now runs
  near ten minutes, so the default `go test` timeout can cut it off (the run
  died in `TestProposeDecree_SamePlayerJoinsAndDeclinesAtOnce_OneStands`). The
  make target passes no `-timeout`; adding one is a small fix for the Makefile.
- **A concurrent landing can still post twice.** `applyAutoChoiceOnRoll` reads the
  plan without a lock, so two landings that overlap (not a sequential retry, which
  `requireLeverageStage` already refuses) can both see `MarActive` unset. The make's
  line shares the same window. Closing it means locking the plan in the
  dice-landing path, a wider change than this item.
- **The line posts before the `resolution_data` save** in `applyAutoChoiceOnRoll`.
  If that save fails, the post stays. The make's line does the same.
- **The board guard does not look at the plan's own state.** Its kinds are asset,
  marginalia, secret, ranking, law and rumor (`log_coverage_board_integration_test.go`).
  So the guarded test shows the post is accepted; the line-count assertion, not the
  guard, is what proves the line is there. That matches the follow-up in
  `docs/work/next/log-guard-followups.md`.
