---
title: "Handler tests: wait on a signal, not a fixed sleep"
order: 63
after: next/lint-integration-test-files.md
---

Two fixed sleeps in `handler/` tests make them slow and, on a loaded
machine, flaky:

- `handler/secrets_frames_test.go:44`: `captureFrames` returns a reader
  that sleeps 100 ms "for the hub" and then copies what arrived. It is used
  across six integration test files (`git grep -n 'captureFrames('`). Where
  a caller expects frames, wait until the expected frame arrives, with a
  deadline. Where it proves a frame did **not** arrive, it needs a positive
  signal to wait for first: for example a frame sent after the action that
  every viewer gets, then assert the forbidden one isn't before it. Decide
  per caller, and list them in the PR.
- `handler/chat_pings_integration_test.go:848`: a 300 ms sleep "both
  registered". Wait with `require.Eventually` on `hub.Manager.IsAccountOnline`
  for both players instead, as `accounts_tables_integration_test.go:160`
  already does.

These files are integration tests, so this waits for the item that lints
them. Done when no fixed sleep is left in those two places, each changed
test is shown going red when the frame it waits for is never sent, and
`make test-integration` passes on a private database. Open work (the "did
not arrive" cases need a design per caller): Sonnet at high.
