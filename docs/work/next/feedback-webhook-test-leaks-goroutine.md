---
title: "Feedback webhook test leaves NotifyDiscord's goroutine running (and races its cleanup)"
order: 85
---

Found while fixing the flaky ops-alert test (`notes/blissful-kapitsa-921feb.md`).
`TestCreateFeedback_CommitsRowEvenWhenWebhookFails` in
`handler/feedback_integration_test.go` has the same shape that made
`TestPostOpsAlert_TruncatesToDiscordLimit` fail on CI, plus a data race.

- `CreateFeedback` starts `go NotifyDiscord(...)`. The test points the webhook at
  a server it has already closed and nothing waits for that goroutine. If a later
  test's server is handed the same port (the kernel does this about once in 9,000
  listens), the stale post lands there and that test reads a message it never sent.
- `NotifyDiscord` reads the package-level `discordWebhookURL` when the goroutine
  *runs*, not when it is started (unlike `PostOpsAlert`, which reads it up front).
  The test's `t.Cleanup(SetDiscordWebhookURL(""))` writes it. Under `-race` that
  is a data race, and in a normal run it can make the goroutine take the "unset"
  branch and log instead of posting.

Not fixed in the ops-alert PR, because it is the integration suite and the
goroutine is started inside the handler, so a wait needs a seam in production
code. Options: read the URL before starting the goroutine (as `PostOpsAlert`
does) and expose a done channel the test can wait on, or have the handler take
a notifier it can be given in tests.

Done when the test waits for the post to end before its server is gone, and
`go test -race -tags integration -run TestCreateFeedback ./handler` is clean.
