---
title: "Go modules: chi 5.5, httprate 0.16.1, x/crypto 0.60, pgx 5.13"
order: 50
after: next/deps-go-security-floor.md
---

All minor bumps, researched 2026-12-05. `go get` each, `go mod tidy`.

- **github.com/jackc/pgx/v5 v5.10.0 → v5.13.0.** 5.12 fixes an SQL injection in
  simple-protocol batches and a `require_auth`/channel-binding bypass; 5.13 a
  `Rows.Values` panic. Our code reaches none of these (no `SendBatch`, no
  simple protocol, no direct `Rows.Values`), but take them. The behaviour
  changes are in the `database/sql` adapter (`pgx/v5/stdlib`), which the app
  doesn't use: it runs on `pgxpool` (`cmd/server/main.go`, `db/store.go`,
  `cmd/resetlink`). `next/deps-migrate-pgx-driver.md` changes that, since
  migrate's pgx driver goes through the adapter.
- **github.com/go-chi/chi/v5 v5.4.0 → v5.5.0.** 5.5's changes are to the
  Sunset and Deprecation headers, Retry-After rounding, `SupressNotFound` and
  `ContentCharset`. Check them against everything of chi's we use:
  `RequestID`, `Logger`, `Recoverer`, `Timeout`, `Compress`, `Profiler`,
  `GetClientIP` (also `handler/respond.go:41`), the `ClientIPFrom*` helpers
  (`cmd/server/main.go:304-359`, `:628`, `:706`, `:726`) and
  `NewWrapResponseWriter` (`middleware/querytrace.go:94`).
- **github.com/go-chi/httprate v0.16.0 → v0.16.1.** `CanonicalizeIP` now turns
  IPv4-mapped IPv6 (`::ffff:a.b.c.d`) into dotted IPv4. It keys our credential
  rate limiter (`cmd/server/main.go:746`). The counters are in memory only, so
  nothing persisted changes. Check the client-IP tests still pass.
- **golang.org/x/crypto v0.57.0 → v0.60.0.** We only use `bcrypt`, which is
  unchanged. 0.60 removes the unmaintained `openpgp` that govulncheck flags at
  module level (we never import it).

Already latest: webpush-go, coder/websocket, go-webauthn, testify. golang-migrate
and lib/pq are the next item.

Verify: `make check-fast`, `make test-integration`.
