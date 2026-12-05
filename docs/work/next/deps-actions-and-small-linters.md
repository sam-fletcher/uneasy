---
title: "Actions to current majors and SHA-pinned; add actionlint, zizmor, shellcheck, ruff"
order: 47
---

**Actions.** All five actions are tag-pinned and several majors behind:

| Action | Now | Latest (2026-12-05) |
|---|---|---|
| `actions/checkout` | v4 | v7 |
| `actions/setup-go` | v5 | v7 |
| `actions/setup-node` | v4 | v7 |
| `actions/upload-artifact` | v4 | v7 |
| `actions/download-artifact` | v4 | v8 |

Read each major's breaking-changes notes. Check that upload and download
artifact versions are compatible with each other. Pin every `uses:` to a full
commit SHA with a `# vX.Y.Z` comment: a tag can be moved under us, and
Dependabot (`next/deps-dependabot.md`) keeps SHA pins current.

**Linters.** These were chosen for the agents who write the code: catch what
breaks silently, little noise (decided 2026-12-05). Each is pinned to an exact
version and installed the way `lint-install` installs golangci-lint (release
binary or pinned wheel, absolute path, version guard).

- **actionlint**: workflows otherwise only fail after a CI round trip. The
  three workflows were clean on the dry run.
- **zizmor**: workflow security. The dry run found `actions/checkout` leaving
  credentials on disk at `ci.yml` and `e2e-nightly.yml`. Add
  `persist-credentials: false` to both, unless a later step needs git auth.
- **shellcheck** on `.claude/hooks/sync_main.sh`: clean today, and cheap.
- **ruff** on the Python (the git guard hooks, tracker scripts). Use an
  explicit `ruff.toml` with a short rule list (pyflakes `F`, bugbear `B`).
  The defaults flagged 19 issues, mostly `EXE001` shebang noise and
  `PLW1510` (`subprocess.run` without `check=`, deliberate in a guard hook).
  Skip `ruff format`.
- **govulncheck**: the audit's most valuable finding came from it (12
  reachable standard-library vulnerabilities), and nothing runs it. Add a
  pinned `make vulncheck` (`go run golang.org/x/vuln/cmd/govulncheck@<version>
  ./...`) and run it as its own CI step. It needs the network for its
  vulnerability database, so it stays out of `check-fast`.
- Add a `make fix` target that runs every linter's autofix. Later linter
  items extend it, so an agent runs one command instead of fixing findings
  by hand.

Skipped on purpose:
- hadolint: two Dockerfiles, and its one real finding is fixed by
  `next/deps-go-security-floor.md`.
- markdownlint: the Markdown is prose, and formatting rules there catch no
  bug.

Postgres 17 waits for this item because both edit the workflows; squawk waits
because it also edits the Makefile's `.PHONY` and `check-fast:` lines
(`Makefile:1-4`, `:196`).

**Where the Makefile edits go.** The Go-track items edit the Makefile too:
`deps-go-security-floor.md` changes the `deadcode` line (`Makefile:213`) and
`deps-golangci-2-15.md` the `GOLANGCI_VERSION` pin (`:122`). They may be open
at the same time as this item, so put this item's version pins and new
targets (`vulncheck`, the linter installs, `fix`) in a new section at the end
of the Makefile, not beside those lines. Hunks that far apart merge cleanly.
`next/deps-playwright-types-node.md` may run beside it. It changes only the
nightly's `runs-on:` line, which is far from anything this item edits, so the
two merge cleanly.

Verify: `make check-fast`; a CI run of each workflow (`workflow_dispatch` for
the nightly and the backup).
