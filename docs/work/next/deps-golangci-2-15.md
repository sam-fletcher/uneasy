---
title: "Tidy .golangci.yml"
order: 60
after: next/deps-migrate-pgx-driver.md
---

The golangci-lint bump to v2.15.0 moved into the security-floor PR: the v2.13.1
binary cannot read Go 1.27.4's export data, so the pin had to move with the Go
floor. That PR also makes the three config changes 2.15 requires (`exhaustive`
`check: map` → `mapliteral`, an empty `govet` `settings:` block, and
`revive`'s `disable-all-rules`) and fixes the findings they raised. What is
left here is the tidy-up.

- **`formatters.settings.goimports.local-prefixes` is still the template's
  `github.com/my/project`** (`.golangci.yml:38-39`). Set it to `uneasy`, the
  module name. Hand-written files already keep `uneasy/…` imports in their own
  group (e.g. `handler/accounts.go:3-21`), so expect a near-empty regroup.
  Check whether the two sqlc-generated files that mix the groups
  (`db/gen/models.go`, `db/gen/players.sql.go`) are linted at all; if they
  are, exclude generated code rather than hand-edit it.
- **`ignore-*` string options became lists in 2.15.** Any the config still sets
  as strings should become lists; `config verify` says which.
- **Drop what doesn't apply.** A grep on 2026-12-05 found no Prometheus,
  protobuf, OpenTelemetry, logr or sqlx in our code. An agent reading this
  config shouldn't have to wonder what these are for.
  - The linters `promlinter`, `protogetter`, `spancheck`, `loggercheck`.
  - Settings blocks for linters that aren't enabled: `exhaustruct`,
    `godoclint`, `mnd`, `inamedparam`.
  - `rowserrcheck.packages: github.com/jmoiron/sqlx`.
  - Two exclusion rules for linters that aren't enabled: the `godot` rule
    (`.golangci.yml:484-485`, which `warn-unused` will flag) and `wrapcheck`
    in the `_test.go` rule.
  - The depguard deny entries for protobuf, satori and gofrs (`:205-210`).
  - The "Golden config for v2.11.4" header (`:4`).
- Keep the complexity linters at their current, loose thresholds.

Verify: `make lint-install && make check-fast`. The diff should be the config
and fixes for any new findings.
