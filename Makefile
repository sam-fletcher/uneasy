.PHONY: build frontend frontend-install server placeholder clean \
        test test-integration test-integration-run test-frontend-unit test-e2e \
        vet check-frontend check sqlc deadcode lint-install lint-check test-hooks \
        tracker tracker-check pr-precheck test-tooling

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
# `-timeout 30m` is headroom, not a target: the `handler` package takes about
# nine minutes, and on a loaded machine it went past go test's ten-minute
# default twice on 2026-12-02.
test-integration:
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) python3 scripts/check_test_database_url.py
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) \
		go test -tags=integration -count=1 -timeout 30m -p 1 ./...

# Run a single integration test (or matching pattern) in one package.
# Usage: make test-integration-run RUN=TestFoo PKG=./handler/...
PKG ?= ./...
test-integration-run:
	@test -n "$(RUN)" || (echo "RUN=<test name or regex> required" && exit 1)
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) python3 scripts/check_test_database_url.py
	TEST_DATABASE_URL=$(TEST_DATABASE_URL) \
		go test -tags=integration -count=1 -timeout 30m -run '$(RUN)' -v $(PKG)

# golangci-lint is pinned, and installed from the project's own release binaries
# rather than from a package manager. Upstream's install docs warn that
# "Homebrew can use an unexpected version of Go to build the binary", and that
# is not cosmetic: a linter built against an older Go panics outright on a newer
# stdlib ("file requires newer Go version go1.27") and takes this target down
# with it. `go install` has the same failure mode for the same reason — it
# compiles against whatever Go is local. The published binaries are built
# against the current Go, so pinning the version here pins the behaviour.
GOLANGCI_VERSION ?= v2.13.1

# Always invoked by absolute path, never through PATH. `go env GOPATH`/bin is
# where the install script puts it, but that directory is not on PATH by
# default on macOS — resolving through PATH would miss it entirely, or find
# some other build of the linter that happens to be installed.
GOBIN_DIR := $(shell go env GOPATH)/bin
GOLANGCI  := $(GOBIN_DIR)/golangci-lint

lint-install:
	curl -sSfL https://golangci-lint.run/install.sh \
		| sh -s -- -b $(GOBIN_DIR) $(GOLANGCI_VERSION)

# Offline guard: fail early and legibly when the installed linter has drifted
# from the pin, rather than letting it surface as puzzling lint differences or
# a panic mid-run.
lint-check:
	@$(GOLANGCI) --version 2>/dev/null | grep -q ' version $(GOLANGCI_VERSION:v%=%) ' || { \
		printf 'golangci-lint is not %s — run: make lint-install\n  have: ' '$(GOLANGCI_VERSION)'; \
		$(GOLANGCI) --version 2>/dev/null || echo 'nothing at $(GOLANGCI)'; \
		exit 1; }

vet: lint-check
	go build ./...
	go fix ./...
	go vet ./...
	$(GOLANGCI) run ./... --fix
	go vet -tags=integration ./...

check-frontend: frontend-install
	cd frontend && npm run check

# Vitest unit tests for pure-TS lib/* modules. Fast, mockless, no DB.
test-frontend-unit: frontend-install
	cd frontend && npm run test:unit

# The Claude Code guard hook: what it must block, and what it must allow.
test-hooks:
	python3 .claude/hooks/test_guard_git.py
	python3 .claude/hooks/test_guard_zsh_globs.py

# The work tracker: one file per item in docs/work/next/ and per owner
# question in docs/work/questions/. `tracker` prints the overview;
# `tracker-check` fails on malformed front matter or a returning TRACKER.md.
tracker:
	@python3 docs/work/tracker.py

tracker-check:
	python3 docs/work/tracker.py --check

# review-pr section 2's mechanical pre-checks for one PR: CI, freshness, the
# public-repo search, the tracker files and e2e coverage. Exits 1 only for a
# personal absolute path in the PR. `make pr-precheck N=<n>`.
pr-precheck:
	@test -n "$(N)" || { echo "usage: make pr-precheck N=<pull request number>" >&2; exit 2; }
	@python3 docs/work/pr_precheck.py $(N)

# The tests for docs/work/ tooling (the tracker and pr-precheck), and for the
# integration database guard in scripts/.
test-tooling:
	python3 docs/work/test_pr_precheck.py
	python3 scripts/test_check_test_database_url.py

# Playwright end-to-end tests. Drives a real browser against the server-e2e
# container on :8090, which is bound to uneasy_test — never the dev DB.
# Assumes `docker compose up` is already running (a preflight aborts the run
# at once, with one message, if the app is down or erroring). Shares
# uneasy_test with `test-integration`, so don't run them concurrently (check
# runs them sequentially).
test-e2e: frontend-install
	cd frontend && npm run test:e2e

check: check-fast test-integration test-e2e

check-fast: $(FRONTEND_BUILT) vet deadcode test check-frontend test-frontend-unit test-hooks test-tooling tracker-check

# Regenerate sqlc bindings after touching db/queries/*.sql or migrations.
sqlc:
	sqlc generate

# Whole-program dead-code report (functions unreachable from main). Catches
# genuinely dead *exported* helpers that golangci-lint's `unused` can't —
# `unused` never flags exported identifiers in importable packages, which is
# how 8 dead Load*Data parsers once hid in game/.
#
# Flags: `-test` treats test functions as roots so production helpers exercised
# only by tests aren't false-flagged (e.g. LoadMakeWarData, used solely by a
# Make War integration test); `-tags integration` compiles the integration-
# tagged test files so those callers are visible. Trade-off: with `-test`, a
# truly dead helper that still has a lingering test will NOT be reported.
deadcode:
	go run golang.org/x/tools/cmd/deadcode@v0.52.0 ./...
