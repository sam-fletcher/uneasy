# frontend/src/lib

Everything the SvelteKit routes import: API client, components, and
cross-cutting browser-side logic. Most non-trivial files carry a short doc
comment at the top explaining the *why*; this is just the map.

## Importing from here

`#lib/…` (package.json `imports`, which maps `#lib/*` to `./src/lib/*`) is
the way in from anywhere in `src/` and the unit tests. Node subpath imports
are exact, so write the file as TypeScript spells it: `#lib/foo.js` for
`foo.ts`, `#lib/foo.svelte.js` for `foo.svelte.ts`, `#lib/api/index.js` for a
folder, and the full name for `Foo.svelte` and `.css`. Leaving the extension
off passes Vite and Vitest but fails `svelte-check`. (The Playwright specs
under `tests/` import with relative paths and never go through this.)

## Layout

- **`api/`** — one file per backend resource (`accounts.ts`, `assets.ts`,
  `plans.ts`, `rolls.ts`, `tables.ts`, …), each a thin typed wrapper around
  `client.ts`'s `fetch` helper. `types.ts` holds the shared response/DTO
  types mirrored from the Go API. `index.ts` re-exports the lot.

- **`components/`** — Svelte components, split by scope:
  - top level — shared, cross-phase UI: `ChatPanel`, `RetinueView`,
    `PublicRecord`, form/modal primitives, etc.
  - `phases/` — one view per game phase (`PrologueView`, `MainEventView`,
    `ShakeUpView`), plus `phases/prologue/` for Prologue-only sub-widgets
    (hand strip, track board).
  - `plans/` — one panel per Main Event plan type (`SeekAnswersPanel`,
    `ProposeDecreePanel`, …), plus `registry.ts` mapping plan type →
    component, `shared.ts` for cross-plan helpers, and subdirs
    (`courtiers/`, `decree/`, `demand/`, `duel/`, `festivity/`, `histories/`, `introductions/`,
    `liaise/`, `propaganda/`, `rumors/`, `seek/`, `war/`)
    for plans complex enough to need their own sub-components: the panel is
    the frame that picks the open step, and each step is a component of its
    own.
  - `shared/` — CSS partials (not components) reused across many
    components: `actionButton.css`, `modalShell.css`, `rankStrip.css`, etc.

- **`plans/resolutionData/`** — one file per plan type, typed parsers/view
  helpers over that plan's `resolution_data` JSON blob. The frontend mirror
  of the per-plan `*ResolutionData` structs in `game/` on the backend.

- **`prologue/`** — Prologue-phase pure logic that isn't UI (currently just
  the points and the order they rank in, the slot outcomes, claim bookkeeping).

- **Top-level `*.ts` files** — cross-cutting browser-side state and pure
  logic that doesn't belong to one component: `ws.ts` (WebSocket client +
  reconnect/resync), `chatFeed.ts` (unified chat/log feed assembly),
  `waitingOn.ts` (the "Waiting On" bar), `tableTitle.ts` (a table's one
  title, shared by its title bar and the profile row), `lawsRumorsSeen.ts`
  (is this law or rumor new to me?), `recordLines.ts` (the status word on a
  Public Record plan line), `secretCounts.ts` /
  `succession.ts` (secret-existence and monarch-succession display rules),
  `severity.ts` / `textLimits.ts` (mirrors of Go-side constants — see each
  file's header comment for which one), `push.ts` (web push
  subscription flow), `pushDevices.ts` (what the server says about the account's
  devices: whether it can be reached, whether this browser is on, and lost
  subscriptions to report), and a handful of small single-purpose helpers
  (`playerColor.ts`, `highlight.ts`, `warGate.ts`,
  `warStayOuts.ts`, `warText.ts` (the war band's and the war panel's wording), `tableHeader.ts`, `assetRisk.ts`, `sceneIdeas.ts`, `useWindowEvents.ts`).
  Most of these exist specifically so their logic is unit-testable
  (`*.test.ts` alongside) without mounting a component — see
  `tableHeader.ts`'s header comment for the pattern.
