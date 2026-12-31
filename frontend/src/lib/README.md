# frontend/src/lib

Everything the SvelteKit routes import: the API client, the components, and
the browser-side logic that doesn't belong to one component. Most non-trivial
files carry a short doc comment at the top explaining the *why*; this is just
the map. The folders are the map: a file's name says what it is, and its
folder says what job it does.

## Importing from here

`#lib/…` (package.json `imports`, which maps `#lib/*` to `./src/lib/*`) is
the way in from anywhere in `src/` and the unit tests. Node subpath imports
are exact, so write the file as TypeScript spells it: `#lib/foo.js` for
`foo.ts`, `#lib/foo.svelte.js` for `foo.svelte.ts`, `#lib/api/index.js` for a
folder, and the full name for `Foo.svelte` and `.css`. Leaving the extension
off passes Vite and Vitest but fails `svelte-check`.

From one job folder to another, and from a folder to the lib root, import with
`#lib/<folder>/…`. Within a folder and its own subfolders a relative import
(`./foo.js`, `../foo.js`) is fine; `components/` does this a lot. Code
outside lib, such as `routes/`, is reached by a relative path, because `#lib`
maps only this folder. (The Playwright specs under `tests/` import with
relative paths too.)

## Where a new module goes

- A new module goes in the folder for its job.
- A module that fits none of the folders stays at this level.
- A handful of loose modules about one job get a folder of their own.
- The whole-app guard tests at this level stay here; a guard about one
  folder's components or styles sits with them. Moving a guard that finds its
  files from `__dirname` can leave it scanning nothing, so check that it still
  finds files after a move.

## Folders

Components:

- **`components/`** — Svelte components. The top level holds the shared,
  cross-phase UI (the chat panel, the retinue, the public record, the form and
  modal pieces). Its subfolders group the components by the part of the screen
  they belong to:
  - **`phases/`** — one view per game phase, plus `phases/prologue/` and
    `phases/shakeup/` for those phases' own widgets.
  - **`plans/`** — one panel per Main Event plan type, with `registry.ts`
    mapping plan type to its preparation form and its panel, `shared.ts` for
    helpers that cross plans, and a subfolder per plan (or group of plans) that
    needs its own sub-components. The panel is the frame that picks the open
    step; each step is a component. The form (`PrepForm.svelte`, in the plan's
    subfolder) is not one of the panel's steps: it is part of the table page.
  - **`chat/`**, **`table/`**, **`peek/`**, **`profile/`**, **`roll/`**,
    **`home/`** — the components of the chat panel, the table page's chrome,
    asset peeks, the profile page, the dice sheet and the home page.
  - **`shared/`** — the shared components and the CSS partials (`actionButton.css`,
    `modalShell.css`, `rankStrip.css`, …) that the components reuse.

Logic that isn't a component:

- **`boot/`** — how the app opens: the stylesheets that wait behind the loading
  title, the note that a player was signed in here, and the capped wait for a
  redirect made while a page is still loading.
- **`api/`** — one file per backend resource, each a thin typed wrapper around
  `client.ts`'s `fetch` helper. `types.ts` holds the shared response types
  mirrored from the Go API; `index.ts` re-exports the lot.
- **`chat/`** — the chat feed: how its lines are assembled, the message box and
  who it speaks as, editing and deleting your own messages, your unsent
  messages and their outbox, mentions, and the markup of system-log lines.
- **`roll/`** — a roll: its dice and their steps, the roll's sheet and its
  line in the chat, what the sheet asks next, the Shake-Up's rolls, and whether
  a player has seen a roll.
- **`sync/`** — the live connection and the reads behind the table page: the
  WebSocket client and its resync, the hand-off of a move's messages, the page
  cache, retries of a failed request, and which of two answers is newer.
- **`notifications/`** — web push and the installed app: subscriptions and
  devices, reminders and mutes, the app's badge and install prompt, and how the
  service worker handles a push.
- **`assets/`** — assets and what is said of them: the new-asset box, the
  "new" dot, the risk rule, secret counts, and the line of succession.
- **`sheets/`** — bottom sheets and overlays: which sheet is open over which
  column, Back and Escape dismissal, swipe to close, long press, and the Help
  sheet.
- **`peek/`** — asset peeks: the one open peek, what opens it, and the names in
  log HTML that open one.
- **`table/`** — the table page's header and title, the step heading and the
  "waiting on" line, the layout's columns, seen markers, and the profile's table
  list.
- **`record/`** — the Public Record and the Rankings sheet: plan and scene
  lines, jumps to a line, laws and rumors, projected rankings and what is
  editable.
- **`war/`** — the war: the Make War gate, the "stay out" choices, the war's
  step text, and `warViewer.ts`, which decides what belongs to the real viewer
  beside a watcher's copy of a war step.
- **`shakeUp/`** — the Shake-Up: the pick, the reaction, the step the screen
  draws from, and the title.
- **`players/`** — a player's identity: colour and shape, and the words for when
  a player was last at the table and whether a reminder can reach them.
- **`tones/`** — the table's tones: the tones list, writes in flight, and seen
  markers.
- **`motion/`** — how the table page moves: when a change is drawn as motion,
  when it is held until the viewer has seen it, and the chip and step
  animations (with `stepRise.css`).
- **`plans/`** — logic that the Main Event plans share, and the logic of one
  plan that has no folder of its own: `festivityDraft.svelte.ts` (Host
  Festivity), `liaiseSecret.ts` (Clandestinely Liaise) and `interference.ts`
  (Spread Propaganda). A plan with several such files gets a folder, as war
  does. Plus two subfolders: `stepLabels/`, each plan's step words, and
  `resolutionData/`, typed views of each plan's resolution data.
- **`prologue/`** — the Prologue's logic that isn't UI: the points and their
  values, the take questions, the claims, the board and round stores, and the
  closing standing.
- **`testing/`** — helpers for the component tests only; the app doesn't
  import them.

A few small modules stay at this level, because each fits no one folder. Each
has a short comment at the top saying what it does, and where it has tests,
they sit beside it. They cover the error boundary and its render-crash report,
the breakpoints, the reduced-motion handling, hold-in-place, the highlight, the
endgame vote, the join link, the passkey, the scene answers and ideas, saved
text, and the small helpers slot text, text limits, the sign-in redirect check
and the window-event hook.
