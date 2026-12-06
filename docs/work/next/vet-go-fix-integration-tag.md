---
title: "make vet's go fix runs without the integration tag"
order: 110
---

`make vet` runs `go fix ./...` with no build tags, so `go fix` never sees the
`//go:build integration` test files. Inline candidates there go unseen: a
helper marked `//go:fix inline` is never inlined, and the `&x` to `new(x)`
rewrite is never applied. On the lint branch, `go fix -tags=integration ./...`
inlined 13 call sites that the untagged run never touched.

Fix: run `go fix` with `-tags=integration` as well (or once per tag set) in
the `vet` target, then confirm the integration files stay clean. Not started.
