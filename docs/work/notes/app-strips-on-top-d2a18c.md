# The connection warning and the update banner: both at the top, on the raised grey

Build of `next/app-strips-on-top` (design round 19). Client only: no server, migration or API change.

## What changed and why

- **The connection warning moved out of the table page** to the very top of the screen. Under the player
  row it implied the chips were still live. `routes/+layout.svelte` draws it, above `UpdateBanner`, as a
  flex sibling of the viewport-height column (the same trick the banner already used, so there is still
  no height plumbing).
- **Shared state, `lib/connectionStatus.svelte.ts`.** The table page still owns the connection
  (`createConnection`'s `onStatus`, the retry). It publishes into the module (`publishConnection`,
  `setConnectionDown`) and clears it in `onDestroy` (`clearConnection`). The layout reads it and shows the
  strip when `down` and a retry exist. Only a table page has a socket, so only it ever raises the state.
- **Both strips stand on `--color-surface`**, a 1px `--color-border` line under each (so one between them
  and one under the last). Checked by pixel: both #242424, lines #333.
- **6 seconds, not 5** (`DISCONNECT_NOTICE_DELAY_MS`; the comment now says why, and no longer points at the
  deleted question file).
- **"Try now" is always live**: no "Trying…" label, no `aria-disabled`; the `trying` prop is gone.
- **Deleted `--color-surface-sunken` and `--neutral-900`** and the three style-guide passages about them
  (Notices entry rewritten: a notice inside the game takes no ground; the two strips about the app take the
  raised grey). `designTokens.test.ts` passes; the unit tests that list the token as forbidden are untouched.
- **Table A to table B.** SvelteKit reuses a page component when only a route parameter changes, and this
  page opens its socket once, in `onMount`, for the id it first saw. So A to B kept A's socket and A's
  board under B's URL (so also A's warning and A's retry). I found it reproduces: with the fix removed,
  no socket opens for B (the e2e spec below fails). The fix is one line in the layout: the children are
  wrapped in `{#key page.params.id}`, so the old table is destroyed (clearing the state) and the new one
  mounts fresh. The table page itself changed only for the state publishing; no id handling went into it
  (`chat-divider-after-hidden-window` edits that file next).
  Only the table route has a param, so every other route's key never changes and nothing else remounts.
- **Several taps on "Try now".** Read `retryNow` in `lib/ws.ts`: only the first tap can connect. After it
  `ws` is CONNECTING (or OPEN, mid-resync) with no retry pending, so no branch connects again; a pending
  retry is cleared by the first tap, and the old socket's late events are ignored by the `sock !== ws`
  guards. So no guard was needed. Two new `ws.test.ts` cases pin it (they pass without any change: there
  was nothing to fix, only a behaviour that is now relied on).

## How it was verified

- `make check-fast`: pass (Go, svelte-check 0 errors, Vitest 3061, hooks, tracker).
- Private server (`:8197`, own database), `connection_notice.spec.ts`: **8 of 8 pass**. Updated for the 6s
  threshold, "Try now" staying live (no `aria-disabled`, no "Trying…"), and the strip at the very top
  (y = 0, above the title bar, on the raised grey, 1px line). New cases: five rapid taps leave one open
  socket; leaving a table while down clears the warning and it never shows on the profile page; moving from
  table A to table B (client-side) shows no warning and opens one socket, for B only.
- The A to B case **fails without the `{#key}`** (checked: rebuilt without it, no socket opened for B).
- 375px screenshots, all opened and looked at: warning alone; warning and the real update banner together
  (the build is a production one, so the banner was raised for real by answering `/_app/version.json` with
  a different version, not inserted by script); the warning gone after reconnecting; the profile page after
  leaving a table while it was down (no warning, banner alone); and the banner alone on the profile page,
  before and after. The "before" is the same page with the banner's background overridden to the old
  `#1e1e1e` by a style tag, not a build of `main`.
- Not run: the integration suite (no Go change); other e2e specs; a real phone; a real network drop (the
  spec cuts the socket with an init script, as before).

## Behaviour changes to look at before merging

- The warning now sits above the title bar and pushes the whole table frame down by its height (about 60px
  at 375px) while it shows, rather than only the panes. The chat strip stays pinned to the bottom edge.
- Moving between two tables without a reload now rebuilds the page. Before, it silently showed the first
  table's board under the second's URL. No link in the app does this today (the profile page is always
  between), so in practice only a history jump could.
- A tab already open on the old code keeps its old strip under the player row until it reloads. That's fine.

## Open questions for the owner

None.

## Noticed, not fixed

- `routes/table/[id]/+page.svelte:691` still says "the connection notice"; accurate, left alone to keep the
  page diff small.
