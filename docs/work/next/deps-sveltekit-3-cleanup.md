---
title: "After SvelteKit 3: delete our version poller, update the goto options"
order: 85
after: next/deps-lib-subpath-imports.md
---

What kit 3 lets us delete or modernise. None of it blocks the upgrade.

- **Delete the hand-rolled new-version check.** Kit 3's `updated.current`
  flips on its own: on tab focus, on visibility change and on data-fetch
  responses.
  - That retires `watchForNewVersion` (`src/lib/appVersion.ts:68`) and its
    throttle, `appVersion.test.ts`, and the call at
    `src/routes/+layout.svelte:51`. `UpdateBanner.svelte` keeps reading
    `updated` from `$app/state`; update its comment that points at
    `$lib/appVersion` (`UpdateBanner.svelte:3`).
  - Set `version: { pollInterval: 0 }` in the `sveltekit()` options. Kit 3
    polls every hour by default, and we chose no timer.
  - `appVersion.ts`'s header explains why there's no timer (each poll costs
    money by waking the stack) and why stale chunks matter after a redeploy (the SPA
    fallback answers a missing chunk with `index.html`). Move both
    explanations into the comment beside the new config, so they outlive
    the file.
- **`goto(…, { replaceState: true })` → `{ replace: true }`:**
  - `routes/+page.svelte:64`, `:103`, `:152`
  - `routes/join/[code]/+page.svelte:33`, `:38`
  - `routes/login/+page.svelte:9`
  - `routes/signup/+page.svelte:11`

  The old option is deprecated but still works.
- **Leave `pushState` alone** (imported at `src/lib/dismissOnBack.svelte.ts:15`,
  called at `:24`) while
  kit 3 still supports it. Its replacement, `goto(…, { shallow: true })`,
  returns a promise. The overlay history adapter's `push` is synchronous
  (`src/lib/overlayHistory.ts:40`) and is called in a loop
  (`overlayHistory.ts:112`).
  - Making it async would let a push race the next one, or a pending
    `back()`. The `try`/`catch` around the loop (`overlayHistory.ts:111-121`)
    also wouldn't catch a rejected promise. The header of `overlayHistory.ts` (around `:30`) describes
    exactly that desync, which stays permanent once it happens.
  - Shallow `goto` also fires `beforeNavigate` and `onNavigate`, and
    `goto('')` may not mean "the current URL" the way `pushState('')` does.
  - Migrate only when kit removes `pushState`, as its own item. Then push
    entries one at a time with awaits, and extend the adapter's unit tests
    (they inject a fake adapter).

Verify: `make check-fast`; the e2e suite (Back-button overlays included); a
deploy-style check that the update banner still appears when the server's
version changes (build twice, swap the server, focus the tab).
