---
title: "make test-integration: the handler package runs into Go's ten-minute timeout"
order: 75
---

The `handler` integration package now takes about nine minutes. With several sessions' suites on one
machine, two runs on 2026-12-02 were cut off by `go test`'s default ten-minute timeout, mid-test, and
had to be rerun by hand with `-timeout 40m`.

**The task:** give `test-integration` (and `test-integration-run`) in the `Makefile` an explicit
`-timeout` (30m is enough headroom), and say why in a comment. CI calls the same target, so check
`.github/workflows/ci.yml` still fits its job timeout.

**Model:** Haiku.
