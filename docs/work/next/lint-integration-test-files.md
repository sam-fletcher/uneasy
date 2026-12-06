---
title: "Lint and format the integration test files"
order: 62
---

`.golangci.yml` sets no `run.build-tags`, so golangci-lint and its formatters
never see a `//go:build integration` file. Those files have built up 221 lint
findings and 63 unformatted files, and agents reading them copy their style.

Counts on `main` at 2e4885f5, with `build-tags: [integration]` turned on, by
linter: testifylint 50, golines 47, unparam 33, modernize 26, usestdlibvars 23,
intrange 22, predeclared 4, unconvert 3, goimports 3, embeddedstructfieldcheck 2,
makezero 2, nolintlint 2, errname 1, perfsprint 1, staticcheck 1, whitespace 1.
Without the tag, `golangci-lint run ./...` reports 0 issues. The formatter diff
(63 files) is the same with either config, and every file in it carries the
integration build tag.

Steps, in order. The decisions are made here; do not reopen them.

1. **Add the tag.** Add `run: build-tags: [integration]` to `.golangci.yml`,
   with a comment saying why. Nothing else in this step.
2. **Mechanical commit.** Run `golangci-lint fmt`, then `golangci-lint run --fix`,
   and nothing else. That clears the formatters (golines, goimports) and the
   auto-fixable linters (modernize, intrange, usestdlibvars, much of testifylint,
   unconvert, perfsprint, whitespace). Its commit body lists the counts left
   afterwards. Once step 1 is in, `make vet` also runs `golangci-lint run --fix`
   over these files, so it rewrites them too.
3. **unparam (33).** These are test helpers whose parameter always gets the same
   value. Exclude `unparam` for `_test.go` files, with a comment saying why:
   helpers keep their parameters for readability at the call site, and the
   non-integration tests already pass with the linter on, so this only drops
   noise. First check whether `exclusions.rules` already has a `_test.go` rule;
   extend that rule rather than adding a second one.
4. **Fix what is left by hand.** testifylint leftovers, predeclared, makezero,
   nolintlint, staticcheck, errname and embeddedstructfieldcheck. Each is a real
   finding: fix it, don't suppress it. If more than about 40 findings remain after
   steps 2 and 3, stop and report the counts per linter instead of fixing them.

Verify: `make check-fast`; `make test-integration` against a private database
(steps 2 and 4 edit integration tests; never `uneasy_test` while e2e is running);
`gofmt -l .` prints nothing.
