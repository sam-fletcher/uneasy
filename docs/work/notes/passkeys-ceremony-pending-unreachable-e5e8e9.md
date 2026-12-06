# passkeys-ceremony-pending-unreachable-e5e8e9

## What changed and why

- `ceremonyStore.pending()` moved from `handler/passkeys.go` into
  `handler/passkeys_test.go`, with its comment. Its body is unchanged.
- Nothing else changed. No assertion was touched: the five calls in
  `passkeys_test.go` and the one in `passkeys_integration_test.go` (tag
  `integration`, same package) still call `s.pending()`.
- Deleted `docs/work/next/passkeys-ceremony-pending-unreachable.md`.

The item left open whether to delete `pending` or keep it as a test-only
helper. The coordinator chose the test-only helper, because it keeps the
direct check of the store's size. Two alternatives were rejected:

- Deleting `pending` and rewriting the assertions to read the store another
  way. That loses the direct size check.
- Running `deadcode` with `-test`. That would hide every other test-only
  function in the repo, not just this one.

`make deadcode` now reports nothing for it. Before, its output was
`handler/passkeys.go:270:25: unreachable func: ceremonyStore.pending`.

## How it was verified

Run against this branch's code, in this worktree:

- `make deadcode`: before the move, the line above; after the move, empty
  output and exit 0.
- `make check-fast`: passed, exit 0.
- `go vet ./handler/` and `go vet -tags integration ./handler/`: both clean.
- `make test-integration` against the private database
  `uneasy_claude_passkeys_ceremony_pending_unreachable_e5e8e9`, never
  `uneasy_test`: exit 0, `ok uneasy/handler`.
- The passkey integration tests (`-run Passkey`, tag `integration`) on the
  same database: all 24 pass. They are the ones that call `pending()`.
  Run without `TEST_DATABASE_URL` they skip, so the run above is what counts.

Not run: e2e and the browser checks. Nothing visible changes, so there are
no screenshots. No new test was added, so there is no new test to prove
bites. The move is covered by the existing five unit tests and the
integration test that already call `pending()`.

## Behaviour changes to look at before merging

None. The method has the same body and the same lock. It is now compiled
only into the test binaries, so the production binary no longer contains
it.

## Open questions for the owner

None.

## Noticed, not fixed

- `gofmt -l handler/` lists three integration test files that this branch
  does not touch: `chat_pings_integration_test.go`,
  `plan_make_war_integration_test.go` and `push_notifications_integration_test.go`.
  They are unformatted on `main` too. Out of scope here.
