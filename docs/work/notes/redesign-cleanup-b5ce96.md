# Redesign cleanup: delete what the migration retired

## What changed and why

Every other `redesign-*` item has merged, so the tokens, files and guard-test support kept alive for
unmigrated screens are removed. I searched for each one first; only what nothing used went.

- **`app.css` loses about 55 declarations.** Deleted: the gold wash (`--color-surface-active`), the warm-strong
  and old warm borders, `--color-border-strong`, the whole violet ramp and chip trio, the gold/blue/red/green
  chip trios except two fills (below), the three muted/tertiary/faint-warm text aliases, `--color-accent-bright`
  and `-muted`, `--color-surface-gold-dim`, `--font-sans`, `--radius-sm/md/lg`, and every primitive that
  only those used (`neutral-300/600/850`, the `parchment-50/200/300/500` steps, most of `gold-*` and
  `blue-*`, `orange-900`, `red-200/700`, `green-700`). Also unused with no job left: `--color-online`,
  `--color-warning-bg`, `--color-warning-ink`, `--color-highlight-ink` (the parchment plan-sheet ground
  they served is gone). A script chased `var()` chains from every use in source, tests excluded, so no
  token went while a component or another token still referenced it.
- **Two tokens swapped in components** (the style guide's recipe named the replacement):
  `--color-text-muted` → `--color-text-secondary` on the table page's `.center-message` (same paint,
  nothing changes), and `--color-border-strong` → `--color-border-control` on Help's die outlines and
  rank-diagram rules (a lighter edge, see below).
- **Files deleted:** `PhaseBadge.svelte` (the last file with a `tokens: not migrated` marker, and the
  only user of the violet chips) and `plans/RowPill.svelte`. Nothing imports either. A scan of every
  `.svelte`/`.ts`/`.css` file under `src` for files with no importer found only these two, plus
  barrels and the service worker that load by other routes.
- **Guard test (`scaleTokens.test.ts`):** the marker support is gone: no `MARKER_*`, no stale/misplaced
  checks, no `marked` in the verdict. A literal anywhere fails, and a file that still carries the old
  marker is judged like any other (a test pins that). The retired-radius rejection is gone too: with
  `--radius-sm/md/lg` deleted, the existing "starts with `--radius-` but isn't a token" error covers
  them (also pinned by a test).
- **New guard (`designTokens.test.ts`):** every `var(--color-*)` / palette primitive a `.svelte` or
  `.css` file names must be defined in `app.css`. An undefined token paints nothing, silently, so a branch
  rebased onto this that still reaches for a deleted token fails loudly instead of rendering a transparent
  box. `styleguide.test.ts` loses its skip list of the three old radii.
- **`docs/STYLE_GUIDE.md`:** the "mid-migration" intro, the retiring-tokens table, the migration-marker
  section, the retiring violet/aliases mentions and the "unmigrated screens" caveats are gone. The meaning
  colours drop the deleted parchment-ground tokens.

## How it was verified

See the PR body for the run results. Against this branch's code: `make check-fast`; a private server
(`make build`) serving the unchanged build and the changed build on one private database, with Help's
"Public Record" and "Dice" topics screenshotted at 375px before and after (the rank rules and die outlines are
the only change a player can see). Not run: `make test-integration` and Playwright e2e (no Go or route
behaviour changed).

## Behaviour changes to look at before merging

- **Help's rank rules and dice outlines.** The Public Record rank rules now use `--color-border-quiet`
  (the style guide's token for "the rules between the record's rows", as `PublicRecord.svelte` does), so they
  draw quieter than before (`neutral-800` against the old `neutral-600`). On Help's raised sheet (`neutral-875`)
  that is almost invisible; `--color-border` (the divider, `neutral-700`) would read, if the owner wants them seen.
- **The Help dice outlines draw lighter, and that is my choice.** `--color-border-strong` (`neutral-600`) became
  `--color-border-control` (`neutral-450`) on the example dice. No recipe covers a die with no owner (a die's
  edge normally keeps its owner's colour), so the control border is a call nobody ruled on.
- Nothing else changes on screen: the other swap and every deletion are of tokens nothing drew.

## Open questions for the owner

- `docs/work/questions/update-banner-tint.md` (already open): it blocks deleting `--color-surface-sunken`.

## Noticed, not fixed

- **Left in place, each with a new `docs/work/next/` item:**
  - `--color-surface-sunken` (+ `--neutral-900`): the update banner (owner question open) and the rank strip
    (`retire-surface-sunken.md`). The recipe says "the page, or raised" without choosing.
  - `--color-chip-green-bg`, `--color-chip-red-bg` (+ `--green-950`, `--red-950`): Help's dice fills
    (`help-dice-fills.md`). The recipe's "plain coloured text; a control's border" doesn't cover a fill in
    a drawing.
- `.action-btn.small` is still used by the prologue's closing stage, and the style guide said it "goes in
  the cleanup piece". It has its own item now: `action-btn-small.md`.
- `adr/009-design-tokens.md` (private) lists ramp steps this PR deleted, and the violet ramp. It is the
  owner's file and I didn't touch it.
- Four component tests (`lobbyShakeupEnd`, `retinuePieces`, `planPanelsC`, `SceneDetailsPanel`/`SceneSetupForm`)
  assert that source doesn't name a retired token. They still pass and now guard against a deleted token
  coming back, but they are redundant with the new `designTokens.test.ts` check.
