# Lint the integration test files

## What changed and why
- `.golangci.yml`: `run.build-tags: [integration]`, so the linters and formatters see the `//go:build integration` test files. This is the cause of the 221 findings and 63 unformatted files. `unparam` is excluded for `_test.go`. `testifylint` `float-compare` is excluded for `_integration_test.go` only: the float64s compared there are integer JSON numbers (ids, counts, sentinels) from deterministic code, so exact equality is the assertion. Coordinator's call, under the owner's delegation of linter choices. Unit tests keep `float-compare` on.
- Commits, in order: config; mechanical (`golangci-lint fmt`, `run --fix`, then `go fix -tags=integration`, which inlined `intPtr` and `i16` at 13 call sites; the now-unused `intPtr`, `i16` and `ptrStr` are deleted); board guard; hand fixes; tracker and this note.
- Hand fixes: `go-require` in the concurrent closing-ready test (the session is set up on the test goroutine, and `sendJSON` asserts nothing); `require-error`, `compares`, `formatter` (`Fatalf`, `Equalf`); `predeclared` (`cap` to `capture`, `make` to `makeOut`); `makezero` in passkey authData; `errname` (`harnessErr` to `errHarness`); `unconvert` (three conversions); `nolintlint` and the stale comment on `currentMonarch` in `handler/monarch.go` (non-test, but a test helper's dependency).
- Auto-fix output cleaned by hand: one `assert.Equal` in `shake_up_gate_closes` had its expected and actual swapped by the fixer, and restoring the order is flagged by testifylint's expected-actual check, so the actual value is now named first; `var _ = g` in `gate_prepare_and_races`; `joinComma` in `integration_harness` (generated `outSb116` name); a stray `;` in a `wg.Go` closure in `chat_pings`. The swap was found by comparing assertion arguments across the mechanical commit: it was the only swap. The other count changes were equivalent rewrites (`Equal` to `Len` or `False`).
- Board guard (`serveGuarded`): reports with `Errorf` and returns, never `FailNow` or `require`; `boardT` drops `FailNow`, so the compiler enforces it.

## How it was verified
- `make check-fast`: passed on this branch (exit 0). It covers vet, `go fix`, `golangci-lint run` with the integration tag on in the config, and the tracker check.
- `make test-integration` on the private database `uneasy_claude_peaceful_boyd_4b6679` (not `uneasy_test`): passed (exit 0), no FAIL lines.
- `golangci-lint run ./...`: 0 findings. `golangci-lint fmt --diff`: clean. `gofmt -l .`: clean.
- Not run: e2e and frontend tests. No frontend files changed.

## Behaviour changes to look at before merging
- Board guard: a snapshot error or a nil harness pool now reports and returns instead of stopping the test. A pre-request failure means the request is not sent; the test still fails.
- `float-compare` is off for `_integration_test.go` only, scoped by message text: the rest of testifylint stays on there. A measured float comparison added there will not be flagged.

## Open questions for the owner
None. The `float-compare` exclusion was the coordinator's call, under the owner's delegation of linter choices.

## Noticed, not fixed
- `make vet` runs `go fix ./...` without the integration tag, so inline findings in integration files go unseen there. Filed as `docs/work/next/vet-go-fix-integration-tag.md`.
