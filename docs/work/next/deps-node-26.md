---
title: "Later: Node 26"
order: 305
after: next/lint-prettier.md
---

Node 26 has been the long-term-support line since 2026-10-28. Node 24 is
supported to 2028-04, so there is no hurry. Move every pin in one PR:

- `frontend/.nvmrc`
- `engines` in `frontend/package.json`
- `node:24-alpine` in `Dockerfile` and `docker-compose.yml`
- `node-version` in both workflows
- `@types/node` to 26.x
- `docs/DEVELOPMENT.md`

Node 26 changes to check against Vite, SvelteKit and Playwright:

- `--experimental-transform-types` is removed.
- `module.register()` is deprecated.
- Extensionless CommonJS files inside `"type": "module"` packages resolve
  differently.
- Undici 8 (Vite's HMR WebSocket).
- Native addons need rebuilding.

Verify: `make check-fast`, `make build`, the e2e suite, `docker build`.

This edits `frontend/package.json` and its lockfile, so never run it alongside another frontend item, including the other later items.
