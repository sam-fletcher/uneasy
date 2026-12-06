# Go 1.27.4, Alpine 3.24, pinned Go tools, and golangci-lint 2.15

Tracker item: `deps-go-security-floor` (deleted). Also picks up the golangci
bump from `deps-golangci-2-15`, at the coordinator's direction.

## What changed and why

- **`go.mod` `go 1.27.0` → `go 1.27.4`.** govulncheck on 1.27.0 reached 12
  standard-library vulnerabilities, all fixed by 1.27.4.
- **`Dockerfile` runtime `alpine:3.19` → `alpine:3.24`.** 3.19 lost security
  support on 2025-11-01.
- **Pins:** `air@v1.67.4` in `Dockerfile.dev`, `.air.toml` and
  `docs/DEVELOPMENT.md`; `sqlc@v1.31.1` in `docs/DEVELOPMENT.md`;
  `deadcode@v0.53.0` on `Makefile`'s deadcode line (the only Makefile line
  changed apart from the golangci pin).
- **`GOLANGCI_VERSION` v2.13.1 → v2.15.0 (Makefile).** v2.13.1 bundles an
  export-data reader that supports version 4; go1.27.4's standard library
  writes version 5. `make vet` therefore fails with `export data version 5 is
  greater than maximum supported version 4`. A v2.13.1 built locally with
  go1.27.4 fails the same way, which is why the Go it was built with is not
  the cause. The pin had to move with the Go floor.
- **`.golangci.yml`, only what 2.15 requires to load:**
  - `govet`: removed the empty `settings:` block (only comments under it,
    so it parsed as null).
  - `revive`: removed `disable-all-rules: false`, which 2.15 rejects.
  - `exhaustive.check`: `map` → `mapliteral`.
- **Findings 2.15 raised, fixed in Go code:**
  - `gametest/options.go` `WithRankings`, and `handler/plan_contract.go`
    `registry`: empty map literals → `make(map[...])`. Same behaviour.
  - `handler/plan_clandestinely_liaise_phases.go` `liaisePhaseLabel`: the
    switch takes `//nolint:exhaustive`. Its only caller passes an advance
    target, and advancing never lands on the terminal phases.
- **Tracker:** `deps-golangci-2-15.md` retitled "Tidy .golangci.yml" and its
  version-bump and `mapliteral` bullets removed (both done here); its
  `.golangci.yml:491-492` reference is now `:484-485`. New
  `passkeys-ceremony-pending-unreachable.md` for the deadcode finding, and
  `liaise-log-parting-label.md` for the log's last phase name.

## How it was verified

Against this worktree's own code:

- `make check-fast`: exit 0. golangci-lint v2.15.0: 0 issues. Go unit tests
  (all packages ok), svelte-check (0 errors), Vitest (3787 tests), hook tests,
  tracker check. deadcode prints the pre-existing `passkeys.go:270` finding
  and exits 0.
- `golangci-lint config verify` (v2.15.0): exit 0.
- `make test-integration` on the private database
  `uneasy_claude_elastic_visvesvaraya_2cf0f4` (not `uneasy_test`): every
  package `ok`, exit 0.
- `docker build .` on alpine:3.24: ok. `apk add ca-certificates tzdata`
  installs. Container served `/healthz` → 200 `ok`.
- `go run golang.org/x/vuln/cmd/govulncheck@latest ./...`: `No
  vulnerabilities found.` / `Your code is affected by 0 vulnerabilities.`

Not run: `Dockerfile.dev` (air@v1.67.4 built into the dev image) and the
`sqlc@v1.31.1` install. No e2e: no browser-facing change.

## Behaviour changes to look at before merging

- None intended at runtime. The image changes from alpine 3.19 to 3.24.
  Go 1.27.4 is a patch release, and the liaise log text is unchanged.
- **Owner step after merge.** `server` and `server-e2e` in
  `docker-compose.yml` both build `Dockerfile.dev`, which starts from
  `golang:1.27-alpine`. If the Go inside those images is 1.27.0 and the
  environment sets `GOTOOLCHAIN=local`, Air fails with "go.mod requires go >=
  1.27.4", because nothing downloads a toolchain. The repo sets neither
  `GOTOOLCHAIN` nor `GOLANG_VERSION`. Rebuild after merging:

  ```bash
  docker compose build --pull server server-e2e
  docker compose up -d
  ```

## Open questions for the owner

- The Clandestinely Liaise advance log names its last phase "When Will I See
  You Again", while the step headings say "the parting". The follow-up item
  `docs/work/next/liaise-log-parting-label.md` asks which should win.

## Noticed, not fixed

- `handler/passkeys.go:270` `ceremonyStore.pending` is unreachable in
  production; filed as its own item.
- `docs/work/next/deps-actions-and-small-linters.md` (another session's file)
  refers to `deps-go-security-floor.md` and the deadcode line; left alone.
