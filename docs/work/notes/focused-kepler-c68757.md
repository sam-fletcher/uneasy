# focused-kepler-c68757 — hand-over note

Branch `claude/focused-kepler-c68757`. Item `deps-actions-and-small-linters` (deleted from `next/`).

## What changed and why

**Actions** moved to the current majors, each pinned to a full commit SHA with a `# vX.Y.Z` comment (the SHAs
come from `gh api repos/actions/<name>/git/ref/tags/<tag>`; all five tags are lightweight, so the ref's SHA is the
commit):

| Action | Was | Now |
|---|---|---|
| `checkout` | v4 | v7.0.1 |
| `setup-go` | v5 | v7.1.0 |
| `setup-node` | v4 | v7.2.0 |
| `upload-artifact` | v4 | v7.0.2 |
| `download-artifact` | v4 | v8.0.2 |

Breaking-change notes read for every major in between. Nothing here is affected: the Node 24 runtime needs runner
2.327.1+ (GitHub-hosted is newer); checkout v6 moved persisted credentials to a separate file (we now persist none);
setup-node v5/v6 auto-cache only when `package.json` has a `packageManager` field and v6 limits it to npm (we set
`cache: npm` explicitly); setup-go v6 reworked toolchain selection (we use `go-version-file`). upload v7 and
download v8 share the v4 artifact backend and are compatible: v7's direct (unzipped) upload is opt-in via
`archive: false`, which we don't use, and v8 fails on a digest mismatch where it used to warn, which is what we want.

**`persist-credentials: false`** on the checkouts in `ci.yml` and `e2e-nightly.yml`. Checked that no later step in
either job needs git credentials: they run `git diff` on the local checkout, `make`, `go`, `npm`, `curl` to
localhost; `gh` in the `report` job has its own checkout-less `GH_TOKEN`. zizmor's `artipacked` finding is gone
(confirmed it returns if the line is removed).

**Linters**, in `make lint-repo`, which is now part of `make check-fast`:
actionlint (told to use the pinned shellcheck for `run:` scripts, so a runner's own copy can't change the verdict),
zizmor (offline in `check-fast`; CI also runs it online as its own step, `make zizmor-online`, with the read-only
workflow token, which checks that pinned SHAs are real commits. That step and govulncheck are the last two in the job, so
a newly published advisory can't skip the lint-diff check or the integration suite), shellcheck on `.claude/hooks/*.sh`, and ruff on `.claude/hooks docs/work scripts`
with `ruff.toml` selecting `F` and `B` only (no format). All four are release binaries installed by
`make tools-install` into `$(go env GOPATH)/bin`, run by absolute path, with a version guard (`make tools-check`)
in front of every use. Pins are at the end of the Makefile in a new section, as the brief asked; only `.PHONY` and
the `check-fast:` line changed above it.

Because the pinned shellcheck now reads the workflows' `run:` blocks through actionlint, it found two things the
dry run (without a shellcheck) hadn't, both fixed without changing behaviour: `ci.yml`'s docs-only test used
`printf | grep -q` under pipefail (SC2337, a real race: `grep -q` can exit early and SIGPIPE the printf), now
`grep -q <<<"$changed"`; and the nightly's literal markdown backticks in single quotes (SC2016), now a
`# shellcheck disable=SC2016` with the reason.

`tools-install` makes the install directory first (a fresh machine may not have `$(go env GOPATH)/bin`), actionlint runs
with pyflakes off (ruff covers Python) so nothing it runs resolves through PATH, and `make fix` also runs zizmor's
safe autofixes (`--fix=safe`; shellcheck and actionlint have none).

**`make vulncheck`** (`go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...`) runs as its own CI step, outside
`check-fast`. **`make fix`** runs ruff `--fix`; Go's fixers stay in `make vet`; later items extend it.

ruff found nothing under `F`/`B`, so no `noqa` was needed anywhere; the hooks are untouched (`make test-hooks`
still passes).

## How it was verified

- `make check-fast` passes locally (with the new linters in it).
- Each linter fails a deliberately broken sample (removed afterwards): actionlint on `${{ github.evnet.name }}`;
  zizmor on an unpinned checkout, a template injection and missing permissions; shellcheck on `rm -rf $DIR/*`
  (SC2115, SC2086); ruff on an unused import (F401) and a mutable default (B006). Output is in the PR.
- `make tools-check RUFF_VERSION=0.0.1` fails with the "run: make tools-install" message.
- `make vulncheck` exited 3 on `go 1.27.0` (12 reachable standard-library vulnerabilities, the audit's finding); after
  rebasing onto the Go 1.27.4 floor (#315) it passes (exit 0).
- zizmor online (`GH_TOKEN` set) passes locally.

**What CI did not run on the PR's first push (before the rebase):** because govulncheck failed first, CI skipped the lint-diff step
(`git diff --exit-code`) and `make test-integration`. The nightly's self-test (`e2e`) passed. Locally I ran
`make check-fast` and `make test-integration` on a private database (this PR changes no Go code, so the integration
run is a check that nothing else broke, not a test of the change). The reordering is in place: govulncheck is now
last.

**Not verified against my code:** `db-backup.yml`'s `upload-artifact` bump (deliberately never dispatched: it
dumps the production database). It is untested until the owner runs it or the Monday schedule fires; the same
action at the same SHA is exercised by the nightly's self-test on this PR. `make tools-install` was run only on
macOS arm64 here; the Linux x86_64 path is what CI runs.

## Behaviour changes to look at before merging

- `make check-fast` now needs `make tools-install` first (a clear error says so). Existing checkouts must run it once.
- The new `govulncheck` CI step failed on the first pushes (Go 1.27.0's standard library). #315 raised the floor to
  Go 1.27.4 and this branch is rebased onto it, so the step passes now. It is the last step in the job, so a
  vulnerability published later fails it without skipping the lint-diff check or the integration suite (as it did
  on the first push, where it came before them).
- `~/go/bin` is shared by every worktree, so the pinned tools (golangci-lint included) are whichever session
  installed last; the version guards turn a mismatch into a clear message instead of odd results. To test a branch
  against its own pins without disturbing others, pass `GOBIN_DIR=<dir>` to `make lint-install tools-install` and
  `make check-fast` (I did).
- `next/deps-dependabot.md` is edited here (not only deleted-from): Dependabot's `github-actions` ecosystem keeps the
  `uses:` SHAs current but not the Makefile's tool pins, which stay manual unless a regex manager is added; the
  entry now says so.
- Not done, on purpose: checksum verification of the downloaded tarballs (HTTPS from the tools' own GitHub releases,
  exact versions; the SHA pins in `uses:` are where the supply-chain risk was).

## Open questions for the owner

None.

## Noticed, not fixed

- zizmor's `auditor` persona flags unpinned `postgres:16-alpine` service images and `secrets-outside-env` in
  `db-backup.yml`. The default persona hides them (13 suppressed); both are deliberate.
- `docs/DEVELOPMENT.md` documents `lint-install` only; the new `tools-install` is added there, but Dependabot
  (`next/deps-dependabot.md`) will need to know the tool pins live in the Makefile and don't get PRs.
