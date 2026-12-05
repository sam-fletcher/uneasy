---
title: "Go 1.27.4 and Alpine 3.24: the security floor, plus pins for air and sqlc"
order: 40
---

Do this first. It is small and it closes known holes.

- **Go 1.27.0 → 1.27.4.** `govulncheck ./...` (2026-12-05) reports 12
  standard-library vulnerabilities that our code reaches (`net/http`, http2,
  `crypto/tls`, `crypto/x509`, `textproto`/multipart, `html/template`), all
  fixed in 1.27.2–1.27.4. Raise the `go` directive in `go.mod` to `1.27.4`.
  The Dockerfiles' `golang:1.27-alpine` tag already floats to the newest patch,
  so production is probably patched. The directive makes sure of it, and
  local toolchains too.
- **Runtime image `alpine:3.19` → `alpine:3.24`** (`Dockerfile`). 3.19 lost
  security support on 2025-11-01. 3.24 is supported to 2028. 3.25.0 shipped
  2026-12-03; wait for a 3.25 point release before moving again. The runtime
  stage `apk add`s `ca-certificates tzdata`; check both still install.
- **Pin the Go tools.** An unpinned tool changes under a dev-image rebuild.
  - `air@latest` → `@v1.67.4` (the latest on 2026-12-05). It appears in
    `Dockerfile.dev:4`, `docs/DEVELOPMENT.md:23` and the comment at
    `.air.toml:3`.
  - The documented `sqlc` install (`docs/DEVELOPMENT.md:294`) → `@v1.31.1`.
  - `deadcode` at `Makefile:213` is pinned to x/tools `v0.52.0`; x/tools is
    at v0.53.0. Bump it.

Verify: `make check-fast`, `make test-integration`, `docker build .` and run
the image (it serves `/healthz`), and `govulncheck ./...` reporting nothing
reached.
