# busy-mestorf-c71ba2 — hand-over note

Branch `claude/busy-mestorf-c71ba2`. Built from `next/deps-sveltekit-3-cleanup.md` (deleted).

## What changed and why

**Our new-version poller is gone; kit 3's own check does the job.** The item's premise was checked in the
installed kit 3.5.0 source, not from docs:

- `runtime/client/client.js` (`_start_router`) adds a `visibilitychange` listener that calls `updated.check()`
  when the tab becomes visible, and a `window` `focus` listener that calls it too. Both run for a plain SPA:
  they need no `load` function and no server response. (The "data-fetch responses" trigger, the
  `x-sveltekit-version` header, can never fire here: our Go server doesn't send it and the app uses plain
  `fetch`.)
- `updated.check()` fetches `_app/version.json` with `cache-control: no-cache` and flips `updated.current` on a
  mismatch. It is a no-op under DEV.
- The option is `kit.version.pollInterval`, default `3_600_000`, typed as "If this is `0`, no polling occurs".
  In `runtime/app/state/client.svelte.js` the timer is created only under `if (!DEV && interval)`, so `0` means
  never. In `sveltekit({ ... })` in `vite.config.ts` it goes beside `adapter` as `version: { pollInterval: 0 }`,
  and the built JS contains no `3600000`/`36e5`.

Two commits plus this one:

1. Deleted `src/lib/appVersion.ts` (nothing else was left in it), `appVersion.test.ts` and the
   `onMount(() => watchForNewVersion())` in `+layout.svelte`. Added `version: { pollInterval: 0 }` with the
   header's two explanations (why a stale chunk dies silently, why no timer) as a comment in `vite.config.ts`;
   `UpdateBanner.svelte` now points there.
2. `goto(…, { replaceState: true })` → `{ replace: true }` at the seven call sites. `pushState` is untouched, as
   the item says.
3. Tracker (item deleted) and this note.

## How it was verified

Against this worktree's code:

- `make check-fast` exit 0 (Vitest 186 files, 3,780 tests; the 9 fewer tests than before are the poller's).
- Playwright **352 passed** (7.6 min, 0 failed, 0 flaky) against this worktree's own server (port 8193, private
  database, since dropped), `back_dismiss.spec.ts` (the phone Back overlays) included.
- **Deploy check**, on two production builds with different version ids (`make build` twice, binaries kept):
  a tab at 375px opened on build A; with no swap, a `visibilitychange` (hidden then visible) and a `focus` made
  kit fetch `version.json` and no banner appeared. Then the server was swapped to build B on the same port and
  the same event fired: "An update is available." with Reload / Later appeared at the top of the login page.
  Screenshot: `banner-after-swap-375.jpg` in the PR.
- The events were synthetic (dispatched from the page, with `document.visibilityState` overridden), not a real
  tab switch. A first attempt used a non-bubbling `visibilitychange` and correctly did nothing: kit listens on
  `window`, and the real event bubbles.

Not run: `make test-integration` (no Go change); a real browser focus/blur; the hourly timer's absence beyond
reading kit's source and grepping the build for the constant.

## Behaviour changes to look at before merging

- **A tab already open on today's build** still runs today's poller after this deploys, so it gets the banner as
  before. Only tabs loaded from this build onward rely on kit's check.
- **No 60 s floor any more.** Kit checks on every focus or visible event, so alt-tabbing back and forth spends one
  request on the tiny static `version.json` each time (events that overlap share one in-flight fetch, and checks
  stop once the banner is up). No DB, no wake-up beyond the visit itself. Accepted rather than re-adding a throttle.

## Open questions for the owner

None.

## Noticed, not fixed

- In the browser pane, `/service-worker.js` failed to register ("An unknown error occurred when fetching the
  script") on a plain `http://localhost` load. Pre-existing, unrelated to this change, and probably a pane quirk; not
  investigated.
- `next/lint-eslint.md` still says `after: next/deps-sveltekit-3-cleanup.md`; `make tracker` treats that pointer as
  done now the file is deleted, so nothing to edit.
