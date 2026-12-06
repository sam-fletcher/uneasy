---
title: "SvelteKit 3, Vite 8, Vitest 5 and TypeScript 6, together"
order: 75
after: next/deps-playwright-types-node.md
---

The big one. These packages move as a set (kit 3.5 peers `vite ^8` and
`vite-plugin-svelte ^7`):

| Package | Now | Target |
|---|---|---|
| `@sveltejs/kit` | 2.70.3 | 3.5.0 |
| `vite` | 6.4.5 | 8.4.1 |
| `@sveltejs/vite-plugin-svelte` | 5.1.1 | 7.3.3 |
| `@sveltejs/adapter-static` | 3.0.10 | 4.0.1 |
| `vitest` | 4.1.12 | 5.1.2 |
| `svelte` | 5.57.3 | 5.60.2 |
| `svelte-check` | 4.4.6 | 4.7.9 |
| `typescript` | 5.9.3 | `~6.0.3` |

**Why TypeScript 6 and not 7.** `svelte-check` 4.7.9 peers TypeScript
`^5 || ^6` and crashes on load under TS 7.0.2 and the 7.1 RC. Kit refuses
7.0 outright. TS 7 is `next/deps-typescript-7.md`.

**What a trial found** (a full `git archive` copy, 2026-12-05, Node 24):

- **Tests and build:**
  - All 3,675 unit tests pass after the `$app/env` rename below.
  - `vite build` passes, about 35% faster.
  - Gzipped JS is about 8.5% smaller (341 kB → 312 kB).
  - Not checked: the CSS size, and anything at runtime.
- **Config changes:**
  - Delete `frontend/svelte.config.js`. Kit 3 throws `config_file_unsupported`
    while it exists. Its settings move into
    `sveltekit({ adapter: adapter({ fallback: 'index.html' }) })` in
    `vite.config.ts`.
  - `$lib` is gone. Add `alias: { $lib: 'src/lib' }` there for now. It works
    in 3.5 but warns that it is deprecated. The lasting fix is
    `next/deps-lib-subpath-imports.md`.
  - `frontend/tsconfig.json` extends `$app/tsconfig`, with
    `"exclude": ["src/service-worker"]` (kit warns without it).
  - The service worker moves to `src/service-worker/index.ts`, with its own
    `src/service-worker/tsconfig.json` extending
    `$app/tsconfig/service-worker`. It still builds to `/service-worker.js`,
    so no Go change, and `push.ts` already registers it with
    `type: 'module'`.
  - `$app/environment` becomes `$app/env`: change `src/lib/renderCrash.ts:12`,
    the comments at `renderCrash.ts:4`, `boundaryError.ts:12` and
    `renderCrash.test.ts:3`, and the mock at `renderCrash.test.ts:5`. The test fails if the mock is missed.
- **svelte-check reports 10 errors:**
  - Nine in `tests/shot.mjs` and `scripts/og-image/render.mjs`. These are
    `.mjs` files that now get type-checked. Type them, or add
    `// @ts-nocheck` with a reason.
  - One typed-route error in `src/routes/profile/+page.svelte`
    (`preloadCode` with a template string). Use
    `resolve('/table/[id]', { id })`.
  - `renotify` in the service worker is still wrong under its own tsconfig.
    Fix it there.
- **Vite 8's default build target** is Safari 16.4, Chrome 111 and
  Firefox 114. We set no `build.target`, so phones older than that would stop
  loading the app. Whether that's acceptable is the owner's call:
  `questions/vite-8-browser-floor.md`. Follow the answer if there is one.
  If not, keep Vite's default and put it under "For the owner" in the PR.
- **Dependabot alerts:** four low-severity alerts are open (SvelteKit
  redirect and prerender XSS, `cookie`, `deepmerge`), triaged as unreachable
  in `docs/work/notes/dep-security-10c2bf.md`. This upgrade clears all but
  `deepmerge`, which vite-plugin-svelte 7 still pulls in at build time. Don't
  dismiss it without asking.

**The deploy.** Players will have tabs and installed apps open on the kit 2
build when this lands.

- A tab still on kit 2 must still raise the update banner against the kit 3
  server. Check what kit 3 serves at `_app/version.json`, and that the old
  client's poller (`src/lib/appVersion.ts`) reads it. Test it: build `main`,
  open a tab, swap in this branch's build, focus the tab.
- The service worker keeps its URL (`/service-worker.js`), so browsers should
  pick up the new one on their own. Check that a device subscribed under the
  old worker still receives a push afterwards.

Verify: `make check-fast`, `make build`, `make test-integration`, the **full**
e2e suite (watch plan flows, the Back-button overlays and the push service
worker), the two deploy checks above, and a look in a real browser at 375px.
Sonnet or better.
