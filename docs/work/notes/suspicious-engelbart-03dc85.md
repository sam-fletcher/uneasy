# suspicious-engelbart-03dc85 — hand-over note

Branch `claude/suspicious-engelbart-03dc85`. Built from `next/lint-eslint.md` (deleted).

## What changed and why

**The frontend now has ESLint**, inside `make check-frontend` (so `make check-fast` and CI) and in `make fix`.
`svelte-check` types the code but flags none of the silent Svelte 5 agent bugs: a dead import, an unkeyed
`{#each}`, a plain `Map` mutated and expected to re-render, a bare link, a forgotten `await`. Config:
[frontend/eslint.config.js](../../../frontend/eslint.config.js); the rules and the reasoning are in
`docs/DEVELOPMENT.md` ("Linting the frontend").

Packages, exact: `eslint` 10.16.0, `typescript-eslint` 8.74.0, `eslint-plugin-svelte` 3.24.1,
`@eslint-community/eslint-plugin-eslint-comments` 4.8.1, `@eslint/js` 10.0.1, `globals` 17.15.0.

Rules: typescript-eslint and Svelte `recommended`; `svelte/prefer-svelte-reactivity` and
`svelte/no-navigation-without-resolve` on; three type-aware rules only (`no-floating-promises`,
`no-misused-promises`, `await-thenable`); every disable comment needs a reason (`require-description`) and an
unused one is an error. Off: `svelte/no-useless-mustaches`, `no-unused-expressions`.

**Two more things the dry run turned up, decided here** (the item named neither):

- `no-explicit-any` is off in tests and Playwright helpers (10 hits: `Component<any>`, untyped `res.json()`), and
  `svelte/no-unused-props` is off for the `*Probe.svelte` stand-ins (3 hits: they take the real component's props
  on purpose). Both are config overrides with the reason beside them.
- **`frontend/go.mod` (new, holds no Go).** ESLint's dependency `flatted` ships a Go package at
  `node_modules/flatted/golang`. Go does not skip `node_modules`, so `./...` found it and `make vet`
  (golangci-lint) failed on four findings in code we don't own. This would have failed CI the moment ESLint
  landed. A `go.mod` in `frontend/` ends the root module there, which fixes every Go tool at once. Nothing embeds
  from `frontend/` (the server embeds `cmd/server/frontend_dist`).

### Counts: item (2026-12-05) vs re-run today (after #322 and #325)

| Rule | Item | Today |
|---|---|---|
| `no-unused-vars` | 72 | 64 |
| `no-floating-promises` | 52 | 51 |
| `svelte/require-each-key` | 48 | 47 |
| `svelte/prefer-svelte-reactivity` | 24 | 24 |
| `svelte/no-navigation-without-resolve` | 22 | 22 |
| `no-misused-promises` / `await-thenable` | — | 6 / 1 |
| other (any 10, unused props 3, svelte-ignore 2, undescribed disable 1) | — | resolved above |

Total 224 before any fix, 0 now.

### Timing

`npm run lint` is about 34–39 s wall locally; about 10 s of that is the non-type-aware rules, so the three
type-aware rules add about 24 s. `make check-fast` takes 76 s end to end. That is under the 60 s the brief set for
the addition, so the lint stays inside `check-fast` and `ci.yml` is untouched. A CI runner is slower than this
laptop: if the first CI run shows the lint step much past a minute, split it into its own step in `ci.yml` (the
`make check-frontend` line would then lose `npm run lint`, and a new `make lint-frontend` would run it).

## How it was verified

Against this worktree's code:

- `make check-fast` exit 0.
- **Both bites shown.** A file with a floating promise and a file with an unused import each fail
  `npx eslint <file>` (`no-floating-promises`, `no-unused-vars`), and with both present `make check-fast` exits
  non-zero at `check-frontend` with both errors listed. Both files removed.
- `npm run test:unit`: 186 files, 3,780 tests, passed (twice, before and after the promise fixes).
- Playwright, full suite, against this worktree's own build and server (private database, dropped):
  **352 passed, 0 failed, 0 flaky** (7.0 min,
  one worker), on port 8173. The `require-each-key` fixes are the only change that can alter what players see, so
  this run is the check on them.

Not run: `make test-integration` (no Go code changed; the only Go-side change is `frontend/go.mod`, and `make
vet` and `go list ./...` were checked with it).

## Behaviour changes to look at before merging

Nothing a player should see changes, by construction. Each place the compiler could not prove it is listed.

**Each keys added (`require-each-key`, 47 blocks).** An unkeyed `{#each}` in Svelte 5 already reuses DOM by
position. Keying by a stable id changes this only when a list reorders or loses a middle item (state follows the
item rather than the slot).

By id (these are the ones that can behave differently): option keys (`opt.key`, `o.key`, `opt.Key`), `h.id`
(HandStrip wilds), `card.id` and `h.card_id` (TrackBoard marks), `p.id` (CounterDemand), `pid` (CouncilRoster),
`a.id` (InvokedArtifacts), `entry.player_id` (RevealedFaces), tab, asset-type and plan names (Help), titles by
`t.name` (ClosingStage), prologue cards by suit and value, `face`, `n` in the intro peer count, option strings, and
the id lists whose server rule allows no repeat (rumors' taken ids; Seek's flawed ids, "at most once").
`ChoicesApplied` rows are keyed by the option's `key`, which I added to the mapped rows, not by the summary text
two options could share.

By position (identical to before; each has a "Keyed by position" comment): the Help example dice, the record's
rows 1..N, the pip row, `SlotText` sentence parts, and the append-only resolution logs whose entries repeat or
have no id: rumors' broken and hide-source asset ids (one asset can be broken twice, so ids repeat), Seek's
revealed ids, declared truths and answered questions, Chronicle's steps and mar entries.

A duplicate key throws in dev and misrenders in production. I checked each list's source for repeats (the server
code for the id lists, the constants for the option lists); the ones that can repeat are the position-keyed ones.

**Map/Set made reactive: none.** All 24 `prefer-svelte-reactivity` hits are either copy-then-reassign of a
`$state` (the toggle handlers, `AssetNewsState.markCard`) or local scratch built and returned inside a `$derived`
or helper, or a constant. Each has a disable comment with that reason; none was mutated in place and read
reactively. `assetNewsState.svelte.ts` got three comment lines only.

**Promises awaited: none.** All 51 floating promises are fire-and-forget by design: each callee catches its own
failure (`loadNames`, `run`, `saveEdit`, `reload`, `refreshWars`, `submit`, `EligibilityLoader.load`, …), is a
`goto` nothing follows, or reports through a chain that settles on its own (`ws.ts` `onResync`). They became
`void`, with a reason; no `await` was added. Two decisions worth a look:

- `profile/+page.svelte`: `getPushState().then(...)` can reject and has no catch. Left as it was (now `void`):
  the e2e fixtures fail a test on an unhandled rejection, so a silent catch would hide the fault.
- `service-worker/index.ts`: `sw.skipWaiting()` is dropped, not given to `event.waitUntil`, to keep install
  timing identical.

**Types changed to accept a promise** (`no-misused-promises`): `WSContext.loadGameState`, the Laws/Rumors `editForm`
snippet's `save`. `dismissOnBack`'s `pushState` promise is dropped on purpose. `make_war.spec.ts` lost a no-op
`await` on Playwright's synchronous `viewportSize()`.

**Navigation:** every link and `goto` goes through `resolve()`; this app has no base path, so the URL is
unchanged. Table links now use `resolve('/table/[id]', { id })`. The entry screen's three `goto(dest())` stay bare,
with a disable comment: `dest()` is the `?next=` path `safeNext` already checked, a runtime value with no route
id.

**Dead props removed** (found by `no-unused-vars`, and svelte-check then found the callers): `SceneDetailsPanel`
`rollActive`/`onRollCreated`, `MainEventView` `laws`/`rumors`, `RollPhase` `bouts`, `BattleCostForm` `formKey`,
`CostOfBattle` `myPart`. None was read. The `SceneDetailsPanel` TODO ("Decide how to handle scene rolls")
still reads, but names no `rollActive` now.

## Open questions for the owner

None.

## Noticed, not fixed

- `pushState` from `$app/navigation` is deprecated in kit 3 ("use `goto(url, { state, shallow: true })`"). It is
  used in `dismissOnBack.svelte.ts`. The kit-3 cleanup (#325) left it on purpose; ESLint does not flag it.
- `RollPhase.test.ts` still passes a `bouts` option to its render helper; the component no longer takes it, so the
  option is inert (the test passes, but its tied-bout case now proves less than its name says).
- `profile/+page.svelte` keeps `editingEmail` and `saveEmail` parked behind a commented-out email row and a TODO;
  they carry a disable comment rather than being deleted.
- `eslint-config-prettier`, which `next/lint-prettier.md` adds last in the flat config, goes after the
  `ts.config(...)` list in `eslint.config.js`; the Svelte plugin's prettier preset is already in `svelte.configs`.
- When TypeScript 7 lands (`next/deps-typescript-7.md`), the type-aware block of `eslint.config.js` is the part
  that needs revisiting: typescript-eslint supports TypeScript below 6.1.
