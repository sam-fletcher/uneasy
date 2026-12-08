# feedback-test-leak-c06da7

## What changed and why

`TestCreateFeedback_CommitsRowEvenWhenWebhookFails` had two faults, both from
`CreateFeedback` starting `go NotifyDiscord(...)` with nothing able to wait for it:

- **Race:** `NotifyDiscord` read the package variable `discordWebhookURL` inside
  its goroutine while the test's cleanup wrote it.
- **Leak:** the goroutine could outlive the test and dial a server the test had
  closed, which the next test's server may be handed (same port).

The fix, in `handler/notify.go` and `handler/feedback.go`:

- `notifyDiscord(...)` (new, unexported) reads `discordWebhookURL` and
  `feedbackLogBodies` **on the caller's goroutine**, hands the copies to the
  goroutine it starts, and returns a `done` channel. Same shape as `postOpsAlert`.
- `NotifyDiscord` stays as the exported production entry point: it calls
  `notifyDiscord` and drops the channel. It now starts its own goroutine, so the
  handlers no longer write `go`.
- `CreateFeedback` and `CreateResetRequest` take a `FeedbackNotifier` argument.
  `cmd/server/main.go` passes `handler.NotifyDiscord`. The feedback test harness
  passes one that calls the real `notifyDiscord` and remembers each `done`;
  `waitForNotifications` waits on them, and runs from `t.Cleanup` for every
  feedback test, not only the one that failed.
- The webhook test now uses a live server that holds the post until released and
  then answers 500, closed only after the wait. It also checks the response came
  back while the post was still in flight.

Rejected seams:

- a package-level `sync.WaitGroup` (hidden shared state; `Add` racing `Wait` is a
  documented misuse);
- a package-level hook variable the test sets (new mutable global, the shape this
  fixes);
- keeping `CreateFeedback(s)` and having the test call the goroutine's body
  itself (wouldn't exercise the handler).

## How it was verified

All against this branch's code, private database `uneasy_claude_feedback_test_leak_c06da7`:

- `go test -race -tags integration -run TestCreateFeedback ./handler`: **red on
  unmodified `main`** (DATA RACE: `SetDiscordWebhookURL` in the test cleanup vs the
  goroutine's read; 3 of 3 runs), **clean** on the branch (`-count=3`).
- `make check-fast` passes. `make test-integration` passes (handler 142 s).
- Bite checks: reading the URL inside the goroutine again does **not** fail the
  test (the test's wait now orders the cleanup write after the read), so the race
  is fixed twice over, by the call-time read and by the wait. Removing the wait
  fails the "called exactly once, and has finished" assertion in 1 of 3 runs, so
  that check is probabilistic. Making the notifier block fails "the response must
  not wait for the webhook" every time.
- Not run: e2e (no UI touched).

## Behaviour changes to look at before merging

None for players. `NotifyDiscord` and the callers' behaviour match: the response
never waits on Discord, it posts when the URL is set and logs when it isn't. One
difference: the URL (and `feedbackLogBodies`) is read when the row is committed,
not a moment later. Both are set once at startup, so this is not observable.

## Open questions for the owner

None.

## Noticed, not fixed

- `NotifyDiscord`'s old doc told callers to run it in a goroutine; the unit tests
  in `notify_test.go` now call `notifyDiscord` and wait on its channel instead.
- No other test in `handler/` starts this goroutine: `CreateFeedback` and
  `CreateResetRequest` are only routed in `feedbackHarness`, and `NotifyDiscord`
  has no other production caller. Render-crash reports don't notify.
