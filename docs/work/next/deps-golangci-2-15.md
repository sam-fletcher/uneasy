---
title: "golangci-lint 2.15 and a tidy .golangci.yml"
order: 60
after: next/deps-migrate-pgx-driver.md
---

Last in the Go track because 2.14 and 2.15 may raise new findings whose fixes
touch Go files, which is easier with no other Go PR open.

- **Bump `GOLANGCI_VERSION`** (`Makefile`) from v2.13.1 to v2.15.0.
  - 2.14 re-enables gosec G407, which may add findings.
  - 2.15 deprecates `exhaustive`'s `check: map` (`.golangci.yml`, the
    `exhaustive:` settings) in favour of `mapliteral`, and turns some
    `ignore-*` string options into lists.
  - Run `golangci-lint config verify`.
- **`formatters.settings.goimports.local-prefixes` is still the template's
  `github.com/my/project`** (`.golangci.yml:38-39`). Set it to `uneasy`, the
  module name. Hand-written files already keep `uneasy/…` imports in their own
  group (e.g. `handler/accounts.go:3-21`), so expect a near-empty regroup.
  Check whether the two sqlc-generated files that mix the groups
  (`db/gen/models.go`, `db/gen/players.sql.go`) are linted at all; if they
  are, exclude generated code rather than hand-edit it.
- **Drop what doesn't apply.** A grep on 2026-12-05 found no Prometheus,
  protobuf, OpenTelemetry, logr or sqlx in our code. An agent reading this
  config shouldn't have to wonder what these are for.
  - The linters `promlinter`, `protogetter`, `spancheck`, `loggercheck`.
  - Settings blocks for linters that aren't enabled: `exhaustruct`,
    `godoclint`, `mnd`, `inamedparam`.
  - `rowserrcheck.packages: github.com/jmoiron/sqlx`.
  - Two exclusion rules for linters that aren't enabled: the `godot` rule
    (`.golangci.yml:491-492`, which `warn-unused` will flag) and `wrapcheck`
    in the `_test.go` rule.
  - The depguard deny entries for protobuf, satori and gofrs (`:205-210`).
  - The "Golden config for v2.11.4" header (`:4`).
- Keep the complexity linters at their current, loose thresholds.

Verify: `make lint-install && make check-fast`. The diff should be the config,
the Makefile pin, and fixes for any new findings.
