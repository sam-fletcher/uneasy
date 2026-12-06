---
title: "Playwright 1.65, @types/node back to 24.x, nightly e2e back on ubuntu-latest"
order: 70
---

First in the frontend track. Every frontend item rewrites
`frontend/package-lock.json`, so they go one at a time.

- **@playwright/test 1.60.0 → 1.65.2.** Since 1.61 Playwright supports
  Ubuntu 26.04, so the `ubuntu-24.04` pin on the `e2e` job in
  `e2e-nightly.yml` can go back to `ubuntu-latest`. The pin exists because
  1.60 can't install Chromium there.
  - Done when `npx playwright install --with-deps chromium` on
    ubuntu-latest stops printing "does not support chromium on
    ubuntu26.04-x64" and the workflow's self-test run is green.
- **Watch these 1.65 changes** (from the release notes, not yet run against
  our suite):
  - Accessible names now leave out text the browser doesn't render, and our
    specs make about 1,000 `getByRole` calls. Look at the hidden-input
    checkbox pattern in `tests/e2e/checkbox.spec.ts` first.
  - Actions now wait for elements to stop being inert, and time out if they
    stay inert. Some specs use inert mirrors on purpose: `prep_copy.spec.ts`,
    `checkbox.spec.ts`, `host_festivity.spec.ts`.
  - Cookie matching follows RFC 6265 (`smoke.spec.ts` copies storageState
    cookies).
  - The bundled Chromium is now 159.
- **Optional:** 1.61's `browserContext.credentials` (a virtual WebAuthn
  authenticator) may let the passkey flows get e2e coverage. That would be a
  separate item if it works.
- **@types/node 25.5.2 → latest 24.x** (24.19.4 on 2026-12-05). The runtime
  is Node 24 everywhere. Types for a different major let code use APIs the
  runtime lacks. Move it with Node itself (`next/deps-node-26.md`).

Verify: `make check-fast`; the full e2e suite against the worktree's own
server (`test-worktree`); the nightly workflow's `workflow_dispatch` run on
ubuntu-latest.
