# Profile: catch a failed push-state read

## What changed and why

`frontend/src/routes/profile/+page.svelte` loaded the notification row with
`void getPushState().then(...)` and no `.catch`. `getPushState` ends in
`registration.pushManager.getSubscription()`, which can reject, so a failure
there escaped as an unhandled promise rejection. The e2e fixtures fail a test
on any such rejection, and ESLint's `no-floating-promises` had been silenced
on this one call with `void` rather than fixed.

The fix adds `.catch(() => {})` to that call, the same as the other two
`getPushState` calls in the file. A failed read keeps the row's current state.
The row's copy and what it shows on failure are unchanged.

## How it was verified

- New spec `frontend/tests/e2e/profile_push_state.spec.ts`: stubs
  `PushManager.prototype.getSubscription` to reject, logs in, opens
  `/profile`, and checks the stub was called and the profile still renders.
  The fixtures fail a test on an uncaught exception, so this pins the catch.
  Run without the catch: **fails** with "push service unavailable" reported
  as a page error. Run with the catch: passes.
- `make check-fast`: passes (after `make fix` reformatted the new spec).
- E2E against this worktree's own server (port 8171, private database
  `uneasy_claude_admiring_ramanujan_fad3c8`), specs that open `/profile`:
  `profile_tables`, `profile_push_state`, `smoke`, `page_cache`, `passkeys`,
  `back_dismiss`, `join_link`, `sheet_swipe`, `connection_notice`,
  `rankings_sheet`: all pass.
- Not run: `make test-integration` (no Go code changed). No screenshots: nothing
  on screen changes.

## Behaviour changes to look at before merging

None on screen. A rejected push-state read is now swallowed silently on the
profile load, as it already was on the refresh and toggle paths.

## Open questions for the owner

None.

## Noticed, not fixed

- `getPushState` has no error path of its own; the three callers each handle
  rejection differently (`.catch(() => {})`, `.catch(() => pushState)`, and now
  this one). Making `getPushState` itself return a safe fallback would remove
  the need for call-site catches. Out of scope for this item.
