# competent-shannon-dd3056 — hand-over note

Branch `claude/competent-shannon-dd3056`. Built from `docs/work/next/ws-test-watcher-connect-race.md`, deleted.
Test-only change: `settleWatcher` is gone and its test calls `connectTableWS` directly. No product code changed.

## What changed and why

PR #269 made `connectTableWS` return only after the hub's `presence.snapshot` arrives, which means the hub has
registered the client. That closes the race where a marker sent straight after the dial was lost. PR #268 had
added `settleWatcher` as a workaround for the same race, and this removes it.

- **`handler/row_advance_stale_integration_test.go`**: deleted `settleWatcher` and its call in
  `TestFinishFocusPass_RowMovedSinceTheReadIsNotAdvancedAgain`. The test now calls `connectTableWS` directly.
  Its `time` import went with the helper. Assertions are unchanged.
- **`connectWatcher`** (`handler/assets_main_character_integration_test.go`): no edit needed. It has no dial of
  its own. It delegates to `connectTableWS` (`lc := &planLifecycle{...}; return connectTableWS(h.t, lc, idx)`),
  so it already waits for registration through #269's wait.

## How it was verified

Against this worktree's code, on the private database `uneasy_claude_competent_shannon_dd3056`:

- `go test -tags=integration -p 1 -count=20 -run '^(…8 names…)$' -v ./handler/`: **160 of 160 passed** (8 tests × 20
  runs), 0 failures, `ok uneasy/handler 102.147s`. Log: `/private/tmp/claude-501/s/582879756373/scratchpad/ws-race-20x.log`.
  The 8 tests whose bodies call `connectTableWS` or `connectWatcher` directly (the shake-up gate file's
  `connectShakeUpWS` is a separate helper, see below):
  - `TestMainCharacterSwap_RepeatOfCurrentMainCharacterSendsNothing`
  - `TestMainCharacterSwap_RepeatedRequestTearsOnce`
  - `TestTearOldMainCharacterMarginalia_LostRaceAnnouncesNothing`
  - `TestTearOldMainCharacterMarginalia_TornElsewhereStillDestroysOnce`
  - `TestHostFestivity_Availability_HostChallengerWithNothingToStakeRefused`
  - `TestHostFestivity_FailedEndEventAnnouncesNothing`
  - `TestHostFestivity_HelperEventsArriveOnlyAfterTheCommit`
  - `TestFinishFocusPass_RowMovedSinceTheReadIsNotAdvancedAgain`
- `make check-fast`: exit 0. Covers lint, Go unit, svelte-check (958 files, 0 errors), Vitest (3311 pass), and the tracker check.
- `go vet -tags integration ./handler/`: clean.

**Not run:** the full `make test-integration` suite, and e2e. Neither touches the changed tests. The 8-test set is
the done-condition from the brief. Nothing was run against `:8080`/`:8090`, which serve `main`.

**Not proven to bite:** no new test was added, and I did not undo #269's wait to show the 20 runs would fail
without it. That check was not in the brief.

## Behaviour changes to look at before merging

None in product code. The row-advance test no longer sends and drains marker frames before its assertions. It
sends its own marker only after `finishFocusPass`, as before, so the extra drain is gone.

## Open questions for the owner

None.

## Noticed, not fixed

- **`connectShakeUpWS`** (`handler/shake_up_gate_closes_integration_test.go:368`) is a third copy of
  `connectTableWS` with no registration wait. It returns straight after the dial, so the same lost-marker race
  can hit the shake-up gate tests. It is not one of the two helpers in this brief. A follow-up can give it the
  same wait, or make it call `connectTableWS` with the harness's `planLifecycle`.
- **gofmt:** `gofmt -l handler/` lists `plan_make_war_integration_test.go`, `push_notifications_integration_test.go`
  and `wait_state_integration_test.go`. None of them is touched by this change, and `make check-fast` still passes.
- The private database `uneasy_claude_competent_shannon_dd3056` is kept, per the work-session skill, in case the
  review sends the PR back. Drop it when the PR merges:
  `docker exec uneasy-db-1 psql -U uneasy -d postgres -c "DROP DATABASE uneasy_claude_competent_shannon_dd3056 WITH (FORCE);"`
- No servers were started, so none need stopping.
