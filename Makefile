.PHONY: build frontend frontend-install server placeholder clean \
        test test-integration test-integration-run test-frontend-unit test-e2e \
        vet check-frontend check sqlc deadcode lint-install lint-check test-hooks test-race \
        tracker tracker-check docs-check pr-precheck pr-shots bite test-tooling points-values leftovers \
        private-e2e pr-copy pr-combine health \
        tools-install tools-check lint-repo lint-migrations zizmor-online vulncheck image-check fix \
        play-games

# Full build: compile the frontend and produce a single Go binary that
# embeds it. Output: ./server
build: frontend server

# Keeps frontend/node_modules at the lockfile's versions. Nothing used to
# reinstall a checkout's node_modules after a lockfile bump, so `make check`
# quietly tested an older SvelteKit/Svelte/Vite than CI, the dev container and
# production did (a host copy sat at kit 2.56.1 against a lockfile at 2.70.3).
# Every target that runs frontend tooling depends on this one. It runs `npm ci`
# only when the lockfile's contents differ from the hash the last install left
# in frontend/node_modules/.installed. So it is a no-op when up to date, it is
# per checkout (each worktree has its own node_modules), and CI's `make
# frontend` then `make check-fast` installs once, not twice.
#
# The stamp is a content hash, not a timestamp, because the dev container runs
# `npm install` at every start, which rewrites package-lock.json with identical
# bytes and a new mtime. A timestamp would reinstall on the host after each
# container restart.
#
# `npm ci` empties node_modules first, which removes the stamp, so an install
# that fails half-way leaves none and is retried. Only the lockfile is hashed,
# not package.json: `npm ci` fails if the two disagree, so a dependency edit
# always reaches the lockfile, and a scripts-only edit needs no reinstall.
# `npm install foo` changes the lockfile and so costs one `npm ci` next time;
# that is the price of a copy that always matches the lock.
FRONTEND_STAMP := frontend/node_modules/.installed

frontend-install:
	@sha=$$(shasum -a 256 frontend/package-lock.json | cut -d' ' -f1); \
	test -n "$$sha" || { echo 'cannot hash frontend/package-lock.json (is shasum installed?)'; exit 1; }; \
	if [ "$$(cat $(FRONTEND_STAMP) 2>/dev/null)" != "$$sha" ]; then \
		echo 'frontend/package-lock.json differs from the last install: running npm ci'; \
		(cd frontend && npm ci) && echo "$$sha" > $(FRONTEND_STAMP); \
	fi

frontend: frontend-install
	cd frontend && npm run build
	mkdir -p cmd/server/frontend_dist
	find cmd/server/frontend_dist -mindepth 1 -not -name .gitignore -exec rm -rf {} +
	cp -R frontend/build/. cmd/server/frontend_dist/

# The cmd/server tests read the embedded frontend (frontend_test.go,
# warmup_test.go) and fail when frontend_dist holds no build. frontend_dist is
# gitignored, so a fresh worktree has none, and only `make frontend` or `make
# build` used to fill it. This file target runs `make frontend` when the build's
# _app directory is missing. Once it exists the target has no prerequisites to
# be stale against, so it is up to date and costs nothing.
#
# It does not check that the build is fresh. The tests need some immutable
# asset to be present, not the latest one. After a frontend change you want the
# embedded server to show, run `make frontend` yourself.
FRONTEND_BUILT := cmd/server/frontend_dist/_app

$(FRONTEND_BUILT):
	$(MAKE) frontend

# Ensure the embed directory has at least one file so `go build` succeeds
# without a frontend build (CI Go-only checks, fresh clones, etc.).
placeholder:
	@mkdir -p cmd/server/frontend_dist
	@test -f cmd/server/frontend_dist/index.html || \
		printf '<!doctype html><html><body>Frontend not built. Run `make build`.</body></html>\n' \
		> cmd/server/frontend_dist/index.html

server: placeholder
	CGO_ENABLED=0 go build -ldflags="-s -w" -trimpath -o server ./cmd/server

clean:
	rm -f server
	mkdir -p cmd/server/frontend_dist
	find cmd/server/frontend_dist -mindepth 1 -not -name .gitignore -exec rm -rf {} +

# ── Tests & checks ───────────────────────────────────────────────────────────
# `test` runs the unit tests with no DB requirement. `test-integration`
# expects TEST_DATABASE_URL to point at a Postgres the suite may TRUNCATE
# between cases — never a dev or production DB. `-p 1` serializes packages
# so they don't race on the shared schema.
#
# `check` is the one-shot pre-commit gate: vet → unit → integration →
# frontend type-check. Requires Postgres for the integration step; if you
# don't have it running, use `make check-fast` instead.

TEST_DATABASE_URL ?= postgres://uneasy:uneasy@localhost:5432/uneasy_test?sslmode=disable

test:
	go test -count=1 ./...

# Both integration targets refuse a TEST_DATABASE_URL that is empty, names no
# database or names the dev database `uneasy`, before any test runs
# (scripts/check_test_database_url.py, tested by `make test-tooling`).
#
# `-timeout 20m` is headroom, not a target: the `handler` package takes about
# five minutes, but at nine a loaded machine twice took it past go test's
# ten-minute default (2026-12-02). It must stay well under the `integration` job's
# `timeout-minutes: 30` in .github/workflows/ci.yml: the limit is per package,
# the job also spends minutes before that package starts, and when GitHub kills
# the job first, Go never prints which test hung (#534, at 30m both).
test-integration:
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) python3 scripts/check_test_database_url.py
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) \
		go test -tags=integration -count=1 -timeout 20m -p 1 ./...

# Run a single integration test (or matching pattern) in one package.
# Usage: make test-integration-run RUN=TestFoo PKG=./handler/...
PKG ?= ./...
test-integration-run:
	@test -n "$(RUN)" || (echo "RUN=<test name or regex> required" && exit 1)
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) python3 scripts/check_test_database_url.py
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) \
		go test -tags=integration -count=1 -timeout 20m -run '$(RUN)' -v $(PKG)

# Whole games played by the server's own "who must act"
# (handler/whole_game_integration_test.go). Not part of test-integration: it runs
# each night (.github/workflows/whole-games-nightly.yml) and by hand. Plays SEEDS
# games from seed SEEDS_FROM and prints a table of what each plan reached; SEED=n
# plays one seed again. Takes a few seconds a game. Same database rules as
# test-integration.
SEEDS ?= 100
SEEDS_FROM ?= 1
SEED ?=
PLAY_FLAGS ?= -v
PLAY_TIMEOUT ?= 60m
play-games:
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) python3 scripts/check_test_database_url.py
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) WHOLE_GAME_SEEDS=$(SEEDS) WHOLE_GAME_SEEDS_FROM=$(SEEDS_FROM) \
		WHOLE_GAME_SEED=$(SEED) \
		go test -tags=integration -count=1 -timeout $(PLAY_TIMEOUT) -run '^TestWholeGames$$' $(PLAY_FLAGS) ./handler

# golangci-lint is pinned, and installed from the project's own release binaries
# rather than from a package manager. Upstream's install docs warn that
# "Homebrew can use an unexpected version of Go to build the binary", and that
# is not cosmetic: a linter built against an older Go panics outright on a newer
# stdlib ("file requires newer Go version go1.27") and takes this target down
# with it. `go install` has the same failure mode for the same reason — it
# compiles against whatever Go is local. The published binaries are built
# against the current Go, so pinning the version here pins the behaviour.
GOLANGCI_VERSION ?= v2.16.0

# Always invoked by absolute path, never through PATH. `go env GOPATH`/bin is
# where the install script puts it, but that directory is not on PATH by
# default on macOS — resolving through PATH would miss it entirely, or find
# some other build of the linter that happens to be installed.
GOBIN_DIR := $(shell go env GOPATH)/bin
GOLANGCI  := $(GOBIN_DIR)/golangci-lint
GOLANGCI_INSTALL_URL ?= https://golangci-lint.run/install.sh

# The install script asks GitHub's API for the tag before downloading, and that
# answers HTTP 429 now and then on a shared CI runner (PR #504's lint job failed
# there once, before any check ran). So it retries, waiting longer each time,
# and fails only when every attempt has. The script is saved to a file first and
# run only if curl succeeded: piped, a failed curl hands `sh` empty input, which
# exits 0 with nothing installed. An attempt counts as good only when the
# installed linter then reports the pinned version (lint-check).
lint-install:
	@script=$$(mktemp) && trap 'rm -f "$$script"' EXIT && \
	for attempt in 1 2 3 4; do \
		if curl -sSfL -o "$$script" $(GOLANGCI_INSTALL_URL) \
			&& sh "$$script" -b $(GOBIN_DIR) $(GOLANGCI_VERSION) \
			&& $(MAKE) --no-print-directory lint-check; then exit 0; fi; \
		echo "lint-install: attempt $$attempt of 4 failed"; \
		[ $$attempt -lt 4 ] && sleep $$((attempt * 20)); \
	done; exit 1

# Offline guard: fail early and legibly when the installed linter has drifted
# from the pin, rather than letting it surface as puzzling lint differences or
# a panic mid-run.
lint-check:
	@$(GOLANGCI) --version 2>/dev/null | grep -q ' version $(GOLANGCI_VERSION:v%=%) ' || { \
		printf 'golangci-lint is not %s — run: make lint-install\n  have: ' '$(GOLANGCI_VERSION)'; \
		$(GOLANGCI) --version 2>/dev/null || echo 'nothing at $(GOLANGCI)'; \
		exit 1; }

# go fix runs with -tags=integration so it also rewrites the integration test
# files. Untagged files are still included: no file is built only without it.
vet: lint-check
	go build ./...
	go fix -tags=integration ./...
	go vet ./...
	$(GOLANGCI) run ./... --fix
	go vet -tags=integration ./...

check-frontend: frontend-install
	cd frontend && npm run check
	cd frontend && npm run lint
	cd frontend && npm run format:check

# Vitest unit tests for pure-TS lib/* modules. Fast, mockless, no DB.
test-frontend-unit: frontend-install
	cd frontend && npm run test:unit

# The Claude Code guard hook: what it must block, and what it must allow.
test-hooks:
	python3 .claude/hooks/test_guard_git.py
	python3 .claude/hooks/test_guard_zsh_globs.py
	python3 .claude/hooks/test_sync_main.py

# The work tracker: one file per item in docs/work/next/ or later/, per cause of small
# findings in seen/, and per owner question in questions/. `tracker` prints the overview;
# `tracker-check` fails on malformed front matter (health-look.md's too, or its absence)
# or a returning TRACKER.md.
tracker:
	@python3 docs/work/tracker.py

tracker-check:
	python3 docs/work/tracker.py --check

# docs/ stays findable: every file in an indexed folder has a line in its index,
# every relative link resolves (heading anchors too), and no Markdown file is
# over 25 KB. The rules and their reasons are in the script's docstring.
docs-check:
	python3 scripts/check_docs.py

# review-pr section 2's mechanical pre-checks for one PR: CI, freshness, the
# public-repo search, the tracker files and e2e coverage. Exits 1 only for a
# personal absolute path in the PR. `make pr-precheck N=<n>`.
pr-precheck:
	@test -n "$(N)" || { echo "usage: make pr-precheck N=<pull request number>" >&2; exit 2; }
	@python3 docs/work/pr_precheck.py $(N)

# Download every screenshot in a PR body into a new directory, one line each, for
# the review that opens them all. `make pr-shots N=<n> [DIR=<new or empty dir>]`.
pr-shots:
	@test -n "$(N)" || { echo "usage: make pr-shots N=<pull request number> [DIR=<new directory>]" >&2; exit 2; }
	@python3 scripts/pr_shots.py $(N) $(DIR)

# The bite check of work-session section 4: break FILE by swapping FROM for TO
# (a literal swap that must match exactly once), run TEST, restore FILE. TEST
# must pass on the unbroken file first; the run exits 0 when it then fails on the
# broken one, which is what a new test must do with its fix removed.
#   make bite FILE=game/foo.go FROM='x > 0' TO='x >= 0' TEST='go test ./game -run TestFoo'
#
# Make would expand a `$` in a value given on the command line, turning `$HOME`
# into `OME` and `"^T$"` into a syntax error. `$(value X)` is the text as typed,
# and make does not expand an expansion's result again, so each value is copied
# into a BITE_* environment variable the recipe's shell reads whole.
bite: export BITE_FILE = $(value FILE)
bite: export BITE_FROM = $(value FROM)
bite: export BITE_TO = $(value TO)
bite: export BITE_TEST = $(value TEST)
bite:
	@test -n "$$BITE_FILE" -a -n "$$BITE_FROM" -a -n "$$BITE_TEST" -a "$(origin TO)" != undefined || \
		{ echo "usage: make bite FILE=<path> FROM=<text, once> TO=<text> TEST=<shell command>" >&2; exit 2; }
	@python3 scripts/bite.py "$$BITE_FILE" "$$BITE_FROM" "$$BITE_TO" "$$BITE_TEST"

# Browser specs against this checkout's own code: builds, serves it on a private
# database and a free port, runs them, cleans up (scripts/private_e2e.py).
#   make private-e2e SPEC="make_war.spec.ts seek.spec.ts" [GREP='a title']
#   make private-e2e SPEC=all      every spec, failures again alone
#   make private-e2e HOLD=1        just serve, until stopped (for shot.mjs, a browser)
private-e2e: export PRIVATE_GREP = $(value GREP)
private-e2e:
	@python3 scripts/private_e2e.py $(if $(filter 1,$(HOLD)),--hold) \
		$(if $(filter all,$(SPEC)),--all) $(addprefix --spec ,$(filter-out all,$(SPEC))) \
		$(if $(value GREP),--grep "$$PRIVATE_GREP")

# One open PR, or several, merged onto the latest main in a throwaway clone
# (scripts/pr_copy.py). pr-copy prints its path, for a reviewer to run and break;
# pr-combine also runs the fast checks there, for PRs about to merge together.
pr-copy pr-combine:
	@test -n "$(N)" || { echo 'usage: make $@ N="<PR number> ..."' >&2; exit 2; }
	@python3 scripts/pr_copy.py $(N) $(if $(filter pr-combine,$@),--check)

# Where the code is growing or getting harder to work in (scripts/health.py): a
# report a person picks a refactor from, never a gate, so it is in neither
# `check` nor `check-fast`. About 20 seconds.
health: frontend-install
	@python3 scripts/health.py

# Finished worktrees and orphaned private databases on this machine. Only lists;
# `make leftovers REMOVE=1` removes what it lists. What it will not touch is in
# the script's docstring.
leftovers:
	@python3 scripts/leftovers.py $(if $(filter 1,$(REMOVE)),--remove)

# The tests for docs/work/ tooling (the tracker's hand-over checks and pr-precheck), and for the
# scripts/ tools: the integration database guard, the bite check, pr_images, pr_shots,
# the docs check, leftovers, private_e2e, pr_copy and health (which runs ESLint,
# hence the frontend install).
test-tooling: frontend-install
	python3 docs/work/test_pr_precheck.py
	python3 docs/work/test_tracker.py
	python3 scripts/test_check_test_database_url.py
	python3 scripts/test_bite.py
	python3 scripts/test_pr_images.py
	python3 scripts/test_pr_shots.py
	python3 scripts/test_check_docs.py
	python3 scripts/test_leftovers.py
	python3 scripts/test_private_e2e.py
	python3 scripts/test_pr_copy.py
	python3 scripts/test_health.py

# Playwright end-to-end tests. Drives a real browser against the server-e2e
# container on :8090, which is bound to uneasy_test — never the dev DB.
# Assumes `docker compose up` is already running (a preflight aborts the run
# at once, with one message, if the app is down or erroring). Shares
# uneasy_test with `test-integration`, so don't run them concurrently (check
# runs them sequentially).
test-e2e: frontend-install
	cd frontend && npm run test:e2e

check: check-fast test-integration test-e2e

check-fast: $(FRONTEND_BUILT) vet deadcode test check-frontend test-frontend-unit test-hooks test-tooling tracker-check docs-check lint-repo

# The hub is shared by every socket's goroutine and the notification tick, and
# its tests only catch an unlocked read under the race detector. Just ./hub/...:
# it is seconds, where the whole suite under -race would not be. Its own line in
# check-fast, so CI's lint job runs it.
test-race:
	go test -count=1 -race ./hub/...

check-fast: test-race

# Regenerate sqlc bindings after touching db/queries/*.sql or migrations.
sqlc:
	sqlc generate

# The Prologue's points values live in game/prologue_points_values.json. After editing it, run this:
# it rewrites the client's copy (frontend/src/lib/prologue/pointsValues.ts), and the Go suite fails
# until it has. Nothing else needs to change (the database stores each slot's kind, not its score).
points-values:
	go test ./game -run TestPointsValues_theClientsCopyIsTheValuesFile -count=1 -args -update-points-values

# Whole-program dead-code gate: fails when any function is unreachable from
# main. Catches genuinely dead *exported* helpers that golangci-lint's `unused`
# can't (`unused` never flags exported identifiers in importable packages,
# which is how 8 dead Load*Data parsers once hid in game/).
#
# The tool exits 0 whatever it finds, so this target fails on its own when it
# prints anything on stdout, and also when the tool itself fails to run (a
# broken build, no network for the pinned module): a gate that can't run must
# not read as a pass.
#
# Strict form: it runs without `-test` and without `-tags integration`, so
# only production code counts as a caller. A function that only tests call is
# a finding. Move it into a _test.go file (as reminderBodyFor was), or delete
# it if nothing needs it. Don't add -test to silence a finding: that hides
# every dead helper that still has a lingering test.
#
# Two limits. It sees only the files this platform builds (GOOS, GOARCH and
# build tags), so code behind another platform's tag is never checked. And a
# package that only tests import (a shared test-helper package, say) has all
# its functions flagged, and "move it into a _test.go file" cannot work for it,
# because a _test.go file is not importable by another package's tests. That
# case has no answer here yet: stop and ask, rather than add -test.
deadcode:
	@out=$$(go run golang.org/x/tools/cmd/deadcode@v0.54.0 ./...) || { \
		echo "deadcode: the tool failed to run, so nothing was checked"; exit 1; }; \
	if [ -n "$$out" ]; then \
		echo "$$out"; \
		echo "deadcode: the functions above are unreachable from main. Delete them, or move a test-only helper into a _test.go file."; \
		exit 1; \
	fi

# ---------------------------------------------------------------------------
# Repo-tooling linters and checks (workflows, shell, Python, vulnerabilities).
#
# Kept in one section at the end of the file on purpose: parallel dependency-
# upgrade items edit the pins and targets above (GOLANGCI_VERSION, deadcode),
# and hunks this far apart merge without conflict. Add new tool pins here too.
#
# Each tool is pinned to an exact version, installed from the project's own
# release binary into the same absolute directory as golangci-lint, and run by
# absolute path, never through PATH — the reasons are the golangci-lint ones
# above (a package manager's build can differ, and ~/go/bin is not on PATH).
# The pins are bare versions, without a leading v, as each tool prints them.
# ---------------------------------------------------------------------------
ACTIONLINT_VERSION   ?= 1.7.12
ZIZMOR_VERSION       ?= 1.33.1
SHELLCHECK_VERSION   ?= 0.12.0
RUFF_VERSION         ?= 0.17.7
SQUAWK_VERSION       ?= 2.75.0
# govulncheck is not installed: `go run` fetches it at this version.
GOVULNCHECK_VERSION  ?= v1.11.0

ACTIONLINT := $(GOBIN_DIR)/actionlint
ZIZMOR     := $(GOBIN_DIR)/zizmor
SHELLCHECK := $(GOBIN_DIR)/shellcheck
RUFF       := $(GOBIN_DIR)/ruff
SQUAWK     := $(GOBIN_DIR)/squawk

# Release asset names differ per tool: map this machine onto each scheme.
TOOL_OS     := $(if $(filter Darwin,$(shell uname -s)),darwin,linux)
TOOL_CPU    := $(if $(filter arm64 aarch64,$(shell uname -m)),aarch64,x86_64)
TOOL_GOARCH := $(if $(filter aarch64,$(TOOL_CPU)),arm64,amd64)
TOOL_TRIPLE := $(if $(filter darwin,$(TOOL_OS)),apple-darwin,unknown-linux-gnu)
# squawk's bare-binary assets say x64 where the others say amd64.
SQUAWK_ARCH := $(if $(filter arm64,$(TOOL_GOARCH)),arm64,x64)

# $(call fetch_tool,<binary>,<tarball url>,<member path>,<leading dirs to strip>):
# stream the tarball and extract just that one member into GOBIN_DIR. The
# archives disagree on layout (binary at the top, or inside a versioned
# directory), hence the member path and strip count per tool.
define fetch_tool
	curl -sSfL "$(2)" | tar -xz -C "$(GOBIN_DIR)" --strip-components=$(4) "$(3)"
	@echo "installed $(GOBIN_DIR)/$(1)"
endef

# squawk publishes a bare binary per platform, not a tarball, so it can't use
# fetch_tool: it is downloaded straight to its path (see tools-install).
tools-install:
	mkdir -p $(GOBIN_DIR)
	$(call fetch_tool,actionlint,https://github.com/rhysd/actionlint/releases/download/v$(ACTIONLINT_VERSION)/actionlint_$(ACTIONLINT_VERSION)_$(TOOL_OS)_$(TOOL_GOARCH).tar.gz,actionlint,0)
	$(call fetch_tool,zizmor,https://github.com/zizmorcore/zizmor/releases/download/v$(ZIZMOR_VERSION)/zizmor-$(TOOL_CPU)-$(TOOL_TRIPLE).tar.gz,zizmor,0)
	$(call fetch_tool,shellcheck,https://github.com/koalaman/shellcheck/releases/download/v$(SHELLCHECK_VERSION)/shellcheck-v$(SHELLCHECK_VERSION).$(TOOL_OS).$(TOOL_CPU).tar.gz,shellcheck-v$(SHELLCHECK_VERSION)/shellcheck,1)
	$(call fetch_tool,ruff,https://github.com/astral-sh/ruff/releases/download/$(RUFF_VERSION)/ruff-$(TOOL_CPU)-$(TOOL_TRIPLE).tar.gz,ruff-$(TOOL_CPU)-$(TOOL_TRIPLE)/ruff,1)
	curl -sSfL -o "$(SQUAWK)" "https://github.com/sbdchd/squawk/releases/download/v$(SQUAWK_VERSION)/squawk-$(TOOL_OS)-$(SQUAWK_ARCH)"
	chmod +x "$(SQUAWK)"
	@echo "installed $(SQUAWK)"

# Offline guard, as lint-check is for golangci-lint: fail early and legibly
# when an installed tool is missing or has drifted from its pin.
define guard_tool
	@$(1) --version 2>/dev/null | grep -q '$(2)' || { \
		printf '%s is not %s — run: make tools-install\n  have: ' '$(1)' '$(3)'; \
		$(1) --version 2>/dev/null | head -n 1 || echo 'nothing there'; \
		exit 1; }
endef

tools-check:
	$(call guard_tool,$(ACTIONLINT),^$(ACTIONLINT_VERSION)$$,actionlint $(ACTIONLINT_VERSION))
	$(call guard_tool,$(ZIZMOR),^zizmor $(ZIZMOR_VERSION)$$,zizmor $(ZIZMOR_VERSION))
	$(call guard_tool,$(SHELLCHECK),^version: $(SHELLCHECK_VERSION)$$,shellcheck $(SHELLCHECK_VERSION))
	$(call guard_tool,$(RUFF),^ruff $(RUFF_VERSION)$$,ruff $(RUFF_VERSION))
	$(call guard_tool,$(SQUAWK),^squawk $(SQUAWK_VERSION)$$,squawk $(SQUAWK_VERSION))

# What each linter reads:
#   actionlint  every workflow: expression, shell and syntax errors that
#               otherwise surface only after a CI round trip. Told which
#               shellcheck to use for the `run:` scripts, so a runner's own
#               copy can't change the verdict, and pyflakes is switched off
#               (ruff covers Python), so nothing it runs comes from PATH.
#   zizmor      the workflows and .github/dependabot.yml, for security
#               (unpinned actions, credentials left on disk, template
#               injection, a Dependabot cooldown), offline here; CI also
#               runs it online (zizmor-online below).
#   shellcheck  the shell scripts under .claude/hooks and scripts.
#   ruff        the Python outside the app (hooks, tracker, scripts); rules in
#               ruff.toml. Lint only: there is deliberately no `ruff format`.
#   squawk      the Postgres migrations this change adds or edits, rules in
#               .squawk.toml (see lint-migrations).
lint-repo: tools-check lint-migrations
	$(ACTIONLINT) -shellcheck=$(SHELLCHECK) -pyflakes=
	$(ZIZMOR) --offline .github
	$(SHELLCHECK) .claude/hooks/*.sh scripts/*.sh
	$(RUFF) check .claude/hooks docs/work scripts

# squawk checks the migrations this checkout adds or changes, against
# MIGRATIONS_BASE: those committed since the base, plus new files not yet
# committed, so a session's own migration is checked before it is committed.
# The applied migrations are history, and are not linted. CI sets
# MIGRATIONS_BASE=HEAD^1: its checkout is GitHub's merge commit, whose first
# parent is the base branch. Locally the base is origin/main.
MIGRATIONS_BASE ?= origin/main

lint-migrations: tools-check
	@git rev-parse --verify --quiet "$(MIGRATIONS_BASE)^{commit}" >/dev/null || { \
		echo "lint-migrations: $(MIGRATIONS_BASE) is not in this checkout (a shallow clone?)."; \
		echo "  Fetch it (git fetch origin main), or set MIGRATIONS_BASE to the commit to diff against."; \
		exit 1; }
	@changed=$$(git diff --name-only --no-renames --diff-filter=AM "$(MIGRATIONS_BASE)...HEAD" -- 'db/migrations/*.up.sql') || exit 1; \
	new=$$(git ls-files --others --exclude-standard -- 'db/migrations/*.up.sql') || exit 1; \
	files=$$(printf '%s\n%s\n' "$$changed" "$$new" | sed '/^$$/d' | sort -u); \
	if [ -z "$$files" ]; then echo "lint-migrations: no new or changed migrations to lint"; exit 0; fi; \
	$(SQUAWK) check --config .squawk.toml $$files

# zizmor with GitHub's API on, for the audits that ask it (is each pinned action
# SHA really a commit of that action's repository? is the action known to be
# vulnerable?). CI runs this as its own step with GH_TOKEN set; locally, give
# it a token (gh auth token prints one). Only zizmor runs here: the other
# linters are in lint-repo, and check-fast runs zizmor offline.
zizmor-online: tools-check
	@test -n "$$GH_TOKEN" || { echo 'GH_TOKEN is not set: zizmor cannot reach GitHub'; exit 1; }
	$(ZIZMOR) .github

# Reachable vulnerabilities in the Go dependencies and standard library. Needs
# the network (the vulnerability database), so it is not part of check-fast;
# CI runs it as its own step.
vulncheck:
	go run golang.org/x/vuln/cmd/govulncheck@$(GOVULNCHECK_VERSION) ./...

# Build the production image and start it on an empty database (the script says
# what it looks for). Needs Docker and takes a minute or more on a cold cache, so
# it is not part of check-fast; CI runs it as its own job. Run it after changing
# the Dockerfile, or a version it pins.
image-check:
	scripts/check_image.sh

# Every autofix the linters above have, so one command replaces fixing their
# findings by hand. Go's own fixers run in `make vet`. Extend this as linters
# are added. zizmor's fixes are its "safe" ones only (it calls --fix
# experimental); shellcheck and actionlint have no autofix. ESLint's fixes
# cover only the few rules that have one: most of its findings are by hand.
# Prettier runs after ESLint so layout is always its, whatever a fix leaves.
fix: tools-check frontend-install
	$(RUFF) check --fix .claude/hooks docs/work scripts
	$(ZIZMOR) --offline --fix=safe .github/workflows
	cd frontend && npm run lint:fix
	cd frontend && npm run format
