# blissful-kapitsa-921feb

The flaky `make check-fast` seen on CI run 48131325392 (PR #379, head 19333cc): its first attempt failed the `lint` job with two messages, the second attempt passed. Neither message was a real problem with that PR. They were two different things.

## What changed and why

**Failure 1, `unreachable func: reminderBodyFor`: not a failure, and not flaky.**

- `deadcode` exits 0 whatever it prints. The `lint` job did not fail on it. GitHub's log annotator turned the printed line into a red `##[error]` annotation, which sits next to the real failure and reads like a cause.
- It was in the *passing* attempt's log too (attempt 2, 18:48:13: the same line, then `ok uneasy/handler`). Running `go run golang.org/x/tools/cmd/deadcode@v0.53.0 ./...` locally on the old `main` prints it every time, exit 0. It has appeared on every CI run since 2026-11-26, when `325606a7` added the function.
- The finding is real, though. `reminderBodyFor` was a three-line wrapper in `handler/push_notifications.go` that only `handler/reminder_body_integration_test.go` called. Production code reached the roster read through `tableFor` and `reminderBody` directly. I deleted the wrapper; the integration test now calls `reminderBody(recipient.ID, tableFor(ctx, q, slog.Default(), tg.Game.ID))`, which is the same two calls production makes, so the test exercises the real seam instead of a wrapper nothing else uses. The test was renamed `TestReminderBody_NamesTheSeatedTablemates` to match. Deadcode now prints nothing.
- I did not choose the other fix (move the helper into a `_test.go` file) because there was nothing left to share: the wrapper added no logic.
- The Makefile comment says `deadcode` runs with `-test` and `-tags integration`; it runs with neither, and never did. Whether that tool should gate `check-fast` is the owner's call: filed as `docs/work/next/deadcode-gate-is-advisory.md`.

**Failure 2, `TestPostOpsAlert_TruncatesToDiscordLimit`: `"[120]" should have 2000 item(s), but has 1`.**

- `120` is the rune `x`. The only code in the package that posts `"x"` is the test before it in the file, `TestPostOpsAlert_ReturnsImmediatelyWhenWebhookHangs` (`PostOpsAlert("x")`). So the truncation test's server received the hung-webhook test's alert.
- `PostOpsAlert` is fire-and-forget by design: it starts a goroutine and returns. The hung-webhook test returned at once, closed its server, and left that goroutine to dial later. When it dialled, nothing was listening on that port, and the post was simply lost. The failure needs one more thing: the next test's `httptest` server got **the same port**. Then the stale post connects to it, and the truncation test reads `"x"` from its channel before its own 2000-rune post.
- Port reuse is rare but real on Linux. 200,000 close-then-listen pairs on `127.0.0.1:0` in the dev container (a Linux kernel) handed the next listener the previous port 23 times, about 1 in 8,700. That is about a one-in-ten-thousand chance per run, which fits a flake seen once.
- Shared state is not the cause. `discordWebhookURL` is read when `PostOpsAlert` is called, not when the goroutine runs, so the package-level URL cannot leak between tests. There is no `t.Parallel` in `handler/` (the only `TestMain` is in an integration-tagged file), and the three tests ran in source order. `-race` and `-shuffle=on` find nothing.
- **Fix:** `PostOpsAlert` now calls `postOpsAlert`, which returns a channel that closes when the goroutine ends. Production behaviour is unchanged (callers ignore it). All three tests wait on it before their server closes, through a small `waitForAlert` helper. The hung-webhook test now also checks that the post is still in flight while the webhook hangs, then releases the handler and waits for the post to end. That is the order that stops the goroutine outliving its test.

**Are the two related?** No. Failure 1 is a printed line from a tool that never fails. Failure 2 is a leaked goroutine in one test file. They share a CI job and nothing else. The first is also in every green run; the second is the only thing that failed the job.

## How it was verified

- **Red check for failure 2, forced.** A throwaway probe (deleted) replayed the hung-webhook test and then bound a second server to the same port, the way the kernel occasionally does. With no wait on the alert's goroutine, the stale `"x"` post reached the second server in **296 of 300** rounds. Waiting for the channel first: **0 of 300**. That shows the mechanism and that the fix removes it.
- **Reproduced naturally, on the old code, in Linux.** On macOS `go test -count=3000 -run TestPostOpsAlert ./handler` never failed. In the dev container's Linux with `GOMAXPROCS=2` (CI's runners have two cores), on a clean `git archive` of the old commit, `go test -count=60000 -run TestPostOpsAlert ./handler` failed **58 times**, every one with the CI message: `ops_alert_test.go:70: "[120]" should have 2000 item(s), but has 1`. That is about 1 in 1,000, more often than the port-reuse figure above because the rest of the run adds timing pressure; the mechanism is the same one the forced probe shows.
- **Same run, fixed code:** `go test -count=8000 -run TestPostOpsAlert ./handler` in the same container: ok, zero failures (about 8 expected at the old rate). A first attempt with 15,000 repeats hit go test's ten-minute limit, not a failure.
- `go test -race -shuffle=on -count=200 -run 'TestPostOpsAlert|TestNotifyDiscord' ./handler`: passes. `-count=300` of the three alert tests alone: passes.
- `make check-fast`: passes **eight times, exit 0 each time, deadcode silent in all**: six on the first version (one run, then five more, the first three with a Docker test load on the same machine) and two on the branch as rebased onto `main`. Then **twice more after the review fix below**, exit 0 both times: ten in all.
- **Review fix, shown both ways.** The first version of the hung-webhook test dropped its `defer close(release)`, so a failed assertion before the release left `srv.Close` waiting on the blocked handler: a hang until the binary's timeout. Forcing a failure (a 150ms sleep before `require.Less(..., 50ms)`): the first version printed `panic: test timed out after 15s`; the fixed one reports `--- FAIL ... (0.15s)`. The release is now a `sync.Once` deferred after `srv.Close`'s defer, so it always runs first.
- `make test-integration` on a private database named after the branch (dropped afterwards): every package ok, `handler` in 182s. `TestReminderBody_NamesTheSeatedTablemates` was also run alone against the same database: passes.

## Behaviour changes to look at before merging

None for players. `PostOpsAlert`'s signature and behaviour are unchanged.

## Open questions for the owner

- Should `deadcode` gate `check-fast`? See `next/deadcode-gate-is-advisory.md`. Until it does, an unreachable-func annotation on a green-looking run is only advice.

## Noticed, not fixed

- Filed as `next/feedback-webhook-test-leaks-goroutine.md`: `TestCreateFeedback_CommitsRowEvenWhenWebhookFails` (`handler/feedback_integration_test.go`) has the same shape: the handler starts `NotifyDiscord` in a goroutine, the test closes its server and resets the webhook URL in `t.Cleanup`, and nothing waits for the goroutine. `NotifyDiscord` reads `discordWebhookURL` when the goroutine *runs*, so under `-race` this is a data race with `SetDiscordWebhookURL("")` as well. It only matters if that test and a later one share a port. Not changed: integration suite, and the handler starts the goroutine itself, so the fix is a wait inside production code or a different test seam.
