---
title: "`make deadcode` never fails, and its comment describes flags it doesn't use"
order: 310
---

Found while chasing a CI flake ([#390](https://github.com/sam-fletcher/uneasy/pull/390)).

`make deadcode` runs `deadcode ./...` and prints what it finds, but the tool
exits 0 whatever it prints, so `make check-fast` cannot fail on it. CI shows
each finding as a red `##[error]` annotation on an otherwise green job, which
read like a failure. The annotation sat on every run from 2026-11-26 until
the test-only `reminderBodyFor` left production code.

The comment above the target says it passes `-test` and `-tags integration`.
The command has neither (and never did: `862d9ef3` added it as plain
`deadcode@latest ./...`). So a function used only by a test is reported,
which is the behaviour the comment says was avoided.

Decide one of:

- **Keep it advisory.** Fix the comment to match the command. The report is
  then a hint for a reviewer, and the annotation is the only signal.
- **Make it a gate.** Fail when the output is non-empty
  (`test -z "$(go run ...)"`), and say whether test-only helpers count. Either
  add `-test -tags integration` (a function only a test calls passes) or keep
  the strict form (it must move into a `_test.go` file, as `reminderBodyFor`
  did).

The gate is the better signal for agents, but it changes what every PR must
satisfy, so it is the owner's call. Touches only `Makefile`.
