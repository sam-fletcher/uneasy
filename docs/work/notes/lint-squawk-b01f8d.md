# Lint new migrations with squawk

Tracker item: `lint-squawk-new-migrations` (deleted). This is the last item of
the December dependency-and-tooling sweep. With it merged,
`deps-dependabot` is startable.

## What changed and why

- **squawk 2.74.0, pinned** (`SQUAWK_VERSION` in the Makefile). It is the
  latest release (`v2.74.0` on `sbdchd/squawk`, checked 2026-12-06). Its
  release assets are bare binaries, so `tools-install` downloads
  `squawk-<os>-<arm64|x64>` straight to `$(GOBIN_DIR)/squawk` and makes it
  executable. `tools-check` guards the version with the same `guard_tool`
  line as the other tools. `squawk --version` prints `squawk 2.74.0`.
- **`.squawk.toml`** at the repo root. `pg_version = "17.0"`, matching dev, CI
  and production. `excluded_rules` is the noise list from the item:
  `require-lock-timeout`, `require-statement-timeout` and
  `require-timeout-settings` (the three timeout rules), `prefer-robust-stmts`,
  `prefer-bigint-over-smallint`, `prefer-bigint-over-int`, `prefer-identity`
  and `require-concurrent-index-creation`. Every other rule stays on,
  including the nine the item lists as the ones that matter. Each excluded name was
  checked against squawk 2.74: squawk rejects an unknown name, so a typo
  fails loudly rather than silently enabling a rule.
- **`make lint-migrations`**, with `MIGRATIONS_BASE ?= origin/main`. It lints
  the `db/migrations/*.up.sql` files that differ from the base
  (`git diff --diff-filter=AM` over `BASE...HEAD`), plus untracked new
  `.up.sql` files, so a session's own uncommitted migration is checked. With
  no such files it prints one line and exits 0. If the base commit isn't in
  the checkout it fails with a message naming the fix. `lint-repo` depends on
  it, so `make check-fast` runs it.
- **CI.** The `lint` job's `make check-fast` step sets
  `MIGRATIONS_BASE: HEAD^1` in its `env:`. On a pull request the checkout is
  GitHub's merge commit, so `HEAD^1` is the base branch, and `HEAD^1...HEAD`
  is exactly the pull request's change. The `fetch-depth: 2` already there is
  what makes `HEAD^1` available.
- **`docs/DEVELOPMENT.md`**: a "Linting migrations" section after the frontend
  linting one, and the squawk mention in the tool list and the `make` target
  list.

Choices made here, not in the item:

- `--no-renames` on the diff. Git's rename detection would list a moved
  migration as `R`, which the `AM` filter drops, so a file moved into
  `db/migrations/` would go unlinted. Without rename detection it shows as an
  add and is linted.
- The inline ignore form is `-- squawk-ignore <rule> -- <reason>` on the line
  above the statement; checked against a `DROP COLUMN` (no finding after it,
  one without). `squawk-ignore-next-line` did not suppress the finding, so it
  is not used.

## How it was verified

- `make check-fast` on this branch: exit 0. The `lint-migrations` line printed
  `lint-migrations: no new or changed migrations to lint`. No migration
  changed, so nothing was linted.
- `make lint-repo`: clean (actionlint, zizmor offline, shellcheck, ruff).
  `make tools-check` passes with the installed binary.
- **Probe, uncommitted:** `db/migrations/071_probe.up.sql` with
  `ALTER TABLE rooms ADD COLUMN probe_col text NOT NULL;`. `make lint-migrations`
  exited 2 (make's code for a failed recipe) with squawk's `adding-required-field`
  error. The probe file was then deleted.
- **Probe, committed:** the same statement committed as a temporary commit,
  then `MIGRATIONS_BASE=HEAD~1 make lint-migrations`. It failed the same way.
  The commit was undone (soft reset, file removed), so the branch has none of it.
- **Edge cases:** `MIGRATIONS_BASE=HEAD^1` on this checkout passes with no files.
  `MIGRATIONS_BASE=nope/none` exits non-zero with the shallow-clone message.
- Not run: `make test-integration` and `make test-e2e`. No Go, SQL or frontend
  code changed. The PR's CI runs the `lint` job, and its log is the proof that
  the step ran in CI.

## Behaviour changes to look at before merging

- **Everyone's local tools must be reinstalled.** `make check-fast` now needs
  squawk 2.74.0 at `$(go env GOPATH)/bin/squawk`. Without it the check fails
  with `squawk is not 2.74.0 — run: make tools-install`, the same as the other
  pinned tools. The owner's machine needs `make tools-install` once.
- Migrations that are not new or changed are never linted, so the 968 findings
  from the item's dry run on the whole history are not reported.

## Open questions for the owner

None.

## Noticed, not fixed

- `tools-install` downloads squawk with no checksum check. The other pinned
  tools have the same gap: `fetch_tool` doesn't verify a checksum either.
- `deps-dependabot` (the next item) says to wait until
  `next/lint-squawk-new-migrations.md` is gone. This PR deletes it.
