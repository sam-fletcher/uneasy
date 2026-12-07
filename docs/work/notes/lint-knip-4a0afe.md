# knip trial: adopted

## What changed and why

knip 6.53.0 (pinned exactly, like the other dev dependencies) now runs as part
of `npm run lint`, so `make check-frontend` reaches it with no Makefile edit.
Config is [frontend/knip.json](../../../frontend/knip.json); it is three lines
because knip's SvelteKit, Svelte, Vite, Vitest, Playwright, ESLint and Prettier
plugins switch on by themselves from `package.json` and `vite.config.ts`. The
route files, `src/service-worker/index.ts`, hooks, `*.test.ts` under `src/` and
the Playwright specs and `globalSetup.ts` were all already entry points. It adds
one entry (`tests/shot.mjs`), one ignore, and `ignoreExportsUsedInFile`.
Cost: about 1.6 s on top of the lint run.

It deleted 14 dead exports (its own commit). There were no unused files and no
unused or unlisted dependencies to delete.

## The measurement

The first run was knip with no config at all, on this tree, with the
`svelte-kit sync` output present: **107 findings**.

| Kind | Raw | Real (dead) | Stray `export` (used in its own file) | Noise |
|---|---|---|---|---|
| Unused files | 1 | 0 | n/a | 1 |
| Unused exports | 48 | 9 | 36 | 3 |
| Unused types | 58 | 5 | 53 | 0 |
| Unused dependencies | 0 | 0 | n/a | 0 |
| Unlisted dependencies | 0 | 0 | n/a | 0 |
| **Total** | **107** | **14** | **89** | **4** |

- **Real (14):** a function or type with no reference anywhere else, which I
  grepped over `src/`, `tests/`, `scripts/`, `cmd/`, `.claude/` and the Makefile,
  including dynamic `import()` and namespace imports. Nine api wrappers, test
  helpers and constants (`redelayReveal`, `createSceneEntry`, `createRoll`,
  `getTable`, `passFocus` in `api/`, `lineIn`, `DEMAND_EVENTS`, `myDice`,
  `planOf` in the duel e2e helpers) and five types (`ScenePost`, `SeverityLevel`,
  and the `MIArrival`, `MIMarOutcome`, `DuelPhase` re-exports in `api/types.ts`).
  The four re-exports there that nothing imported through (the others stay,
  because `types.ts` uses the same names in its own file).
- **Stray `export` (89):** the declaration is used, but only inside its own
  file, so the `export` keyword is redundant and the code is alive. 21 of the
  "types" are the `api/types.ts` barrel of per-plan `*ResolutionData` re-exports.
  A true finding, but not dead code, so deleting nothing would fix it. One config
  line (`ignoreExportsUsedInFile`) takes all 89 off the report.
- **Noise (4):** `tests/shot.mjs` is a hand-run tool (the `drive-plan` skill), so
  nothing imports it; it is an `entry`. `COLUMN_MIN_PX`, `COLUMN_MAX_PX` and
  `GUTTER_PX` in `breakpoints.ts` are read as *text* by `layoutTokens.test.ts`,
  which greps the source for the constant's name, so no import exists;
  `ignoreIssues` for that file.

After config: 14 findings, 14 real, 0 noise. Before config, 14 of 107 were
real, which is not "most". What decides adoption is that the only large block
(89 stray exports) is one setting, and the remaining 4 noise items are three
config lines, none of them a per-line comment.

## How it was verified

- Against this worktree's code: `make check-fast` passed (exit 0), which now
  includes knip, ESLint, Prettier, svelte-check and Vitest. `npm ci` was run
  after the lockfile change.
- Proved it bites: with an extra unused devDependency in `package.json` and two
  files nothing imports, knip printed "Unused files (2)" and "Unused
  devDependencies (1)" and exited 1. Restored afterwards.
- e2e on a private server (port 8173, own database, both dropped after) built
  from this worktree: `propose_duel` and `make_demands` specs, 34 passed. The
  only deleted module those specs import from is `helpers/propose_duel.ts`
  (`myDice`, `planOf`); `make_demands.spec.ts` was included because it has its
  own `planOf`, which the same-name grep first matched.
- Not run: `make test-integration` (no Go changed) and the full e2e suite. The
  other deletions are `src/` api wrappers and constants that no code imports, so
  svelte-check and the build would fail on a use.
- Not checked: CI. knip needs `frontend/.svelte-kit`, which `npm ci` (via
  `prepare`) and `npm run check` create. A bare `npx knip` in a fresh clone
  without either prints `$app/tsconfig not found` errors for the config files,
  though it still reports.

## Behaviour changes to look at before merging

- `make check-frontend` can now fail on a dead export an agent leaves behind.
  The fix is to delete it.
- Nothing in the running app changes: the deleted exports were never imported.
  The matching server routes (`/rolls`, `/pass-focus`, `/redelay-reveal`,
  `/rows/{n}/summary`) are untouched.

## Open questions for the owner

None.

## Noticed, not fixed

- Four `api/` wrappers were dead but their server routes may be too
  (`POST /tables/{id}/rolls`, `POST /plans/{id}/redelay-reveal`,
  `POST /tables/{id}/rows/{n}/summary`); Go's `deadcode` does not see routes
  with no client. Left alone: Go is out of scope here.
- `passFocus` in `tests/e2e/make_war.spec.ts` is a local helper that shadows the
  deleted `api/turn.ts` one by name; it is unchanged.
