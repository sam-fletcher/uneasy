# Go modules: pgx 5.13, chi 5.5, httprate 0.16.1, x/crypto 0.60

Tracker item: `deps-go-modules` (deleted). Next in the chain:
`deps-migrate-pgx-driver`.

## What changed and why

- **`github.com/jackc/pgx/v5` v5.10.0 → v5.13.0.** Picks up the 5.12 fixes for
  an SQL injection in simple-protocol batches and a `require_auth` /
  channel-binding bypass, and 5.13's fix for a `Rows.Values` panic. Our code
  reaches none of those paths (no `SendBatch`, no simple protocol, no direct
  `Rows.Values`), but the fixes are cheap to take.
- **`github.com/go-chi/chi/v5` v5.4.0 → v5.5.0.** The changes are to Sunset,
  Deprecation, Retry-After, `SupressNotFound`, `ContentCharset`, `Throttle`
  and `Maybe`. We use none of those. The chi files we do use are unchanged
  between the two versions: `client_ip.go` (`ClientIPFrom*`, `GetClientIP`),
  `wrap_writer.go` (`NewWrapResponseWriter`), `RequestID`, `Logger`,
  `Recoverer`, `Timeout`, `Compress` and `Profiler`.
- **`github.com/go-chi/httprate` v0.16.0 → v0.16.1.** `CanonicalizeIP` now
  turns IPv4-mapped IPv6 into dotted IPv4. It keys the credential limiter in
  `cmd/server/main.go` (`credentialIPKey`). The counters are in memory only.
- **`golang.org/x/crypto` v0.57.0 → v0.60.0.** We use only `bcrypt`, which is
  unchanged. 0.60 drops the `openpgp` package that govulncheck flagged at
  module level.
- **Indirect bumps from `go mod tidy`:** `jackc/puddle/v2` 2.2.2 → 2.2.3,
  `golang.org/x/sync` 0.23.0 → 0.25.0, `golang.org/x/sys` 0.48.0 → 0.50.0,
  `golang.org/x/text` 0.42.0 → 0.44.0. Nothing imports them directly.
- **New test, `TestClientIPFoldsV4MappedRemoteAddr`
  (`cmd/server/client_ip_test.go`).** It runs a `::ffff:a.b.c.d` socket peer
  (dev) and a mapped proxy peer with a mapped XFF entry through
  `credentialIPKey` and checks both key as dotted IPv4. See "How it was
  verified": this test does not discriminate between httprate 0.16.0 and
  0.16.1.

Not touched: golang-migrate, `lib/pq` (next item), `Makefile`,
`.github/workflows/`.

## How it was verified

Against this branch's code:

- `make check-fast`: passed (exit 0). Includes `vet`, `deadcode`, the Go unit
  suite, `check-frontend`, the frontend unit suite, the hook and tooling
  tests, and `tracker-check`.
- `make test-integration` against the private database
  `uneasy_claude_deps_go_modules_f42170` (not `uneasy_test`): passed (exit 0)
  for every package: `cmd/server`, `db`, `game`, `gametest`, `handler`
  (487s), `hub`, `middleware`, `ops`.
- `govulncheck@latest ./...`: "No vulnerabilities found." There is no
  `make vuln` target on `main`. The govulncheck target is in the unmerged
  `deps-actions-and-small-linters` item, so the item's "Done when" line could
  not be satisfied by a make target and was run directly.
- Client-IP tests: all seven `TestClientIP*` pass on the bumped modules.
- The new v4-mapped test passes on httprate 0.16.0 as well. chi's
  `ClientIPFrom*` resolvers unmap `::ffff:` before `credentialIPKey` runs
  (`parseRemoteAddr` and `parseHeaderAddr` both call `Unmap`), so the httprate
  fold is never reached through our resolver. The test pins the end-to-end
  behaviour, but does not prove the httprate bump.

Not run: no UI was changed, so no screenshots and no e2e run. The e2e suite
was not run against this branch.

## Behaviour changes to look at before merging

- **pgx 5.11 changed the connection-string parsers.** The URI parser is now
  libpq's. The keyword/value parser is too. Our DSNs in the Makefile,
  `docker-compose.yml`, CI and the test-worktree skill parse fine. Things that
  would now fail: a bare IPv6 host in a URI (must be bracketed), and a
  backslash in a keyword value (must be doubled).
- **pgx 5.12 enforces `require_auth` and `channel_binding=require`.** A
  connection string carrying `channel_binding=require` now needs a server
  that completes channel-binding authentication, or it is refused. Neon
  connection strings often include that parameter. The production
  `DATABASE_URL` is not in the repo, so I could not check it. See the open
  question below.
- **pgx 5.11 `timestamptz` text scans** are now returned in `time.Local`, the
  same as the binary format has always been. Our scans use binary, so no
  change is expected.

## Open questions for the owner

- **Production `DATABASE_URL`: does it carry `channel_binding=require`?** If
  it does, the connection needs to complete channel-binding auth under pgx
  5.13, which Neon should do. Check it on Railway before the deploy. This is
  not something the repo can answer.
- **Should the govulncheck step become a `make` target?** `main` has none. It
  is in the unmerged `deps-actions-and-small-linters` item, so the
  "Done when" line for this item named a target that does not exist yet.

## Noticed, not fixed

- The `handler` integration package takes about 8 minutes on this machine,
  while the rest of the suite is under a second per package. Not a
  regression from this change: the run was started and finished on the same
  code, and the number was not measured on `main` before the bump.
