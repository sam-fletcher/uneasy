---
title: "deadcode flags ceremonyStore.pending as unreachable"
order: 35
---

`make deadcode` (x/tools v0.52.0 and v0.53.0) reports
`handler/passkeys.go:270:25: unreachable func: ceremonyStore.pending`.
The function has no production caller: only the passkey tests call it
(`handler/passkeys_test.go`, `handler/passkeys_integration_test.go`). The
target exits 0, so the report does not fail `check-fast`.

Decide which it is: delete `pending` and rewrite those assertions to read the
store another way, or keep it as a test-only helper and make `deadcode` stop
reporting it. Found while bumping deadcode in the security-floor PR; the
finding predates that PR.
