---
title: "The connection warning and the update banner: both at the top, on the raised grey"
order: 55
---

The owner ruled the shell's two strips about the app (design round 19, canvas page `r19`, rows 1
and 11; build from `R19-111-A-both`, with `R19-110-A-conn` for the warning alone):

- **Both strips stand on the raised grey** (`--color-surface`), the sheet's ground: they're about
  the software, not the game, and "raised" already means the layer above the panes. The update
  banner moves off `--color-surface-sunken`; the connection warning, untinted today, gains the
  same ground.
- **The connection warning moves to the very top of the screen, above the title bar.** Under the
  player row it implied the chips were still live, when nothing on the page updates once the socket
  is gone. When both show, the warning comes first, the update banner under it, a 1px
  `--color-border` line between them and under the last one.
- **It shows after 6 seconds, not 5** (`DISCONNECT_NOTICE_DELAY_MS` in `lib/ws.ts`; update the
  comment: a recovery on the second retry lands at about 4–5s, and at 5 it could flash and vanish).
- **"Try now" stays live:** drop the "Trying…" label and the aria-disabled state; each tap calls the
  retry again. The words "Reconnecting…" already say an attempt is running. Its tone (orange
  warning), mark (triangle) and words stay as built.

**Where it lives.** The update banner renders in `routes/+layout.svelte`, as a flex sibling of the
viewport-height column (`UpdateBanner.svelte`'s comment explains why there is no height plumbing).
The warning must sit above it in that same column, so it moves out of the table page: the table page
keeps owning the connection (`createConnection`'s `onStatus`, `tryConnectionNow`) and publishes
"down" and the retry through a small shared state module (for example
`lib/connectionStatus.svelte.ts`) that the layout reads. Clear it when the table page unmounts, so a
warning never follows the player to the profile page. Only the table page has a socket, so only it
ever sets the state.

**Then delete the sunken grey:** `--color-surface-sunken` and `--neutral-900` in `app.css` (the
rank strip already moved off it), and the sentences about it in `docs/STYLE_GUIDE.md` (line ~58 under
Surfaces, the Notices entry at ~880, and ~1207). Reword the Notices entry: a notice inside the game
takes no ground; the two strips about the app take the raised grey. `designTokens.test.ts` fails if
anything still names a deleted token; several tests list `--color-surface-sunken` as forbidden,
which stays true.

**Verify** at 375px: the warning alone, both strips together, and the warning gone after
reconnecting (block the socket in Playwright with `page.routeWebSocket`, after the page has loaded).
The banner is inert in a dev build, so check its look the way round 19 did: insert its markup by
script, or unit-render the layout pieces.

**Files:** `lib/components/UpdateBanner.svelte`, `lib/components/table/ConnectionNotice.svelte` and
`connectionNotice.render.test.ts`, `routes/+layout.svelte`, `routes/table/[id]/+page.svelte`,
`lib/ws.ts`, a new `lib/connectionStatus.svelte.ts`, `app.css`, `docs/STYLE_GUIDE.md`.

**Model:** Sonnet (state moves from a page to the layout around it, and must clear on leaving).
Touches the table page, as does `chat-divider-after-hidden-window`; build one after the other.
