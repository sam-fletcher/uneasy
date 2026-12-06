# deps-sveltekit-3-82b137 — hand-over note

Branch `claude/deps-sveltekit-3-82b137`. Built from `next/deps-sveltekit-3.md` (deleted).

## What changed and why

The frontend toolchain moves as one set, because kit 3.5 peers `vite ^8` and
`vite-plugin-svelte ^7`: SvelteKit 2.70.3 → 3.5.0, Vite 6.4.5 → 8.4.1, vite-plugin-svelte 5.1.1 → 7.3.3,
adapter-static 3.0.10 → 4.0.1, Vitest 4.1.12 → 5.1.2, Svelte 5.57.3 → 5.60.2, svelte-check 4.4.6 → 4.7.9,
TypeScript 5.9.3 → `~6.0.3`. TypeScript stays on 6: svelte-check and typescript-eslint can't run 7 yet
(`next/deps-typescript-7.md`).

What the move forced:

- **Config.** `svelte.config.js` is deleted (kit 3 throws `config_file_unsupported` while it exists). Its adapter
  settings moved into `sveltekit({ adapter: adapter({ fallback: 'index.html' }) })` in `vite.config.ts`, with the
  same comment. Kit 3 dropped `$lib`, so `alias: { $lib: 'src/lib' }` sits beside it. It works and warns on every
  run that it is deprecated; `next/deps-lib-subpath-imports.md` is the lasting fix.
- **tsconfig.** `frontend/tsconfig.json` extends `$app/tsconfig`. Kit 3's base no longer lists what to check, so
  TypeScript walked `build/` (about 2,000 errors in minified output). `exclude` now names `node_modules`, `build`,
  `.svelte-kit/output`, `test-results`, `playwright-report` and `src/service-worker`. The trial ran on a
  `git archive` copy with no `build/` and missed this.
- **Service worker.** `src/service-worker.ts` → `src/service-worker/index.ts` with its own tsconfig extending
  `$app/tsconfig/service-worker`. Still builds to `/service-worker.js`. Excluding it from the main tsconfig would
  have silently stopped type-checking it, so `npm run check` now ends with `tsc -p src/service-worker/tsconfig.json`
  (the Makefile only calls `npm run check`, so no Makefile change). That check caught `renotify`, which TypeScript 6's
  DOM typings dropped though Chromium still honours it: the options object is now typed
  `NotificationOptions & { renotify?: boolean }`.
- **`$app/environment` → `$app/env`** in `renderCrash.ts`, its test and mock, and two comments.
- **svelte-check's 10 errors**: `tests/shot.mjs` and `scripts/og-image/render.mjs` got JSDoc types (no
  `@ts-nocheck`). The profile page's `preloadCode(\`/table/${id}\`)` is now `preloadCode('/table/[id]')`:
  **the item's `resolve('/table/[id]', { id })` doesn't type-check**, because kit 3's `preloadCode` takes a *route id*,
  not a pathname. That's also exactly what the comment there says it wants (one call covers every table).
- **A Svelte 5.58.1+ behaviour change broke the step heading** (found by the e2e suite, not the trial).
  `MainEventView`'s heading-claim count was changed with `headingClaims -= 1` inside a release function, which runs
  as an effect teardown. Svelte 5.58.1 made teardowns read state as it stood *before* the batch destroying them, so
  when a roll opens (the preparation step's release and the roll's claim land in one batch) the release wrote back a
  stale count: two headings on screen (`play_steps`, `make_introductions` mar) or none (`host_festivity` end-event).
  Passes on svelte 5.58.0, fails from 5.58.1 (bisected on the same build). The count now lives in a plain variable
  copied into the `$state`, so no teardown reads reactive state. A pin to 5.58.0 was the alternative; I fixed the
  pattern instead. Players on the live site would have seen this the moment a roll opened.
- **`back_dismiss.spec.ts`** read `history.state['sveltekit:states']`, which kit 3 replaced with
  `history.state['sveltekit:metadata'].state`, a devalue string. The spec's `overlayDepth` probe decodes it. The app's
  Back-button behaviour itself was unaffected (the spec's later steps pass unchanged); only the probe was blind.
  No source file reads `history.state`.

## How it was verified

All against this branch's own server (`:8193`, private database), never the docker containers:

- `make check-fast` passed (svelte-check 0 errors, Vitest 187 files / 3,789 tests, Go unit, hook and tracker tests).
- `make build` passed; `docker build --target frontend-builder` passed, including `npm ci` where `prepare`
  (`svelte-kit sync`) runs with no `vite.config.ts` copied yet (the `|| echo ''` guard still holds).
- `make test-integration` on a private database: all packages ok.
- Full Playwright suite on the final build: **352 passed, 0 failed** (55 files, 7.4 min). An earlier full run before
  the heading fix had 348 passed / 4 failed: `back_dismiss` (the probe above) and the three heading specs. Each
  failure was reproduced alone, and the three heading ones passed against `main`'s binary on the same database.
- **Deploy check 1, update banner.** Built `main`, opened a tab in real Chrome, swapped the same port to this
  branch's server, waited out the 60 s floor in `appVersion.ts`, came back to the tab: "An update is available."
  appeared, the tab never reloaded (a marker on `window` survived). Headless Chrome kept both tabs `visible`, so
  `bringToFront` alone didn't fire an event; a synthetic `focus` event (one of the two the poller listens for) did.
  Kit 3 serves `_app/version.json` in the same `{"version": "<id>"}` shape.
- **Deploy check 2, push.** Real Chrome (Playwright's Chromium has no push service) subscribed under `main`'s
  worker, got a real FCM endpoint, and received a push sent with the server's VAPID keys (control). After the swap and
  `registration.update()` the same registration was running this branch's worker (build id read from inside the
  worker), the subscription was still there, and a second push to the same endpoint showed its notification.
  Triggered with a one-off sender, not the app's own notification tick. I ran the whole check twice (the second time on
  the final build): the post-swap push showed both times; the pre-swap control showed in the first run and missed its
  20 s window in the second (FCM latency; the send returned 201 both times).
- **375px.** Lobby, a table mid-plan (alice and bob), the chat tab, a main-event table and the profile page, on the
  same parked games, before (main's binary) and after (this branch's final build): byte-identical PNGs. (The profile
  lists whatever tables the database holds, and the e2e run had added some between my first and second pass, so its
  pair was retaken back to back on one database.)
- **Bundle size** (gzip -9 over `_app/**`): JS 375,705 → 348,961 B (−7.1%, 83 → 79 files); CSS 36,327 → 37,361 B
  (+2.8%, 40 → 42 files; raw 164,889 → 164,142).
- `npm audit`: 0 vulnerabilities. `deepmerge` is gone from the lockfile altogether (the item expected
  vite-plugin-svelte 7 to keep it), and `cookie` is 2.0.2, so all four open Dependabot alerts should close on merge.
  I didn't dismiss anything.

Not verified: a real phone or old browser; the natural browser-initiated service-worker update check (I called
`registration.update()`); iOS push.

## Behaviour changes to look at before merging

- **Vite 8's default build target** (Safari 16.4, Chrome 111, Firefox 114; Vite 6's was Safari 14, Chrome 87,
  Firefox 78). I set no `build.target`. iPhones on iOS 14.0 to 16.3 and Android Chrome 87 to 110 stop loading the app.
  The owner's question is `questions/vite-8-browser-floor.md`, unanswered.
- Every Vite/Vitest/svelte-check run prints kit's deprecation warning for `alias` until `#lib` lands.
- `pushState` from `$app/navigation` is deprecated in kit 3 (warns once in dev); the cleanup item deliberately leaves it.

## Open questions for the owner

- The browser floor above (existing question file, untouched).

## Noticed, not fixed

- `next/deps-sveltekit-3.md` claimed `deepmerge` would remain and that the profile fix is `resolve(...)`; both were wrong
  (now deleted with the item).
- `next/deps-sveltekit-3-cleanup.md` says kit 3's `updated.current` polls on focus. Not checked here; that item must
  run its own banner check.
