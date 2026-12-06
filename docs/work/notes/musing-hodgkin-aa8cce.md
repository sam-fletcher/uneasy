# musing-hodgkin-aa8cce — hand-over note

Branch `claude/musing-hodgkin-aa8cce`. Built from `next/lint-prettier.md` (deleted).

## What changed and why

**The frontend is formatted with Prettier**, checked in `make check-fast` and CI, applied by `make fix`.
Parallel sessions wrote the frontend slightly differently, which put whitespace in diffs and conflicts. Config:
[frontend/.prettierrc.json](../../../frontend/.prettierrc.json) and
[.prettierignore](../../../frontend/.prettierignore); the practice is in `docs/DEVELOPMENT.md` ("Formatting the frontend").

Packages, exact: `prettier` 3.10.2, `prettier-plugin-svelte` 4.2.0, `eslint-config-prettier` 10.1.9. Style is the
closest to the code today: tabs, single quotes, width 120, `arrowParens: "always"`, `trailingComma: "all"`.
Scope: `.svelte`, `.ts`, `.js`, `.css`, `.json`, `.html` under `frontend/`. Ignored: build output, `package.json` and
the lockfile (npm rewrites them with two-space indents), `static/`, `scripts/og-image`, and `*.md`.

Commits, in this order (the first four are the PR as first opened; the rest were added on top after review):

1. **Add Prettier and its ESLint presets, not yet applied**: packages, config, `format` / `format:check` scripts,
   `eslint-config-prettier` and the Svelte plugin's prettier preset last in `eslint.config.js`.
2. **Format the frontend with Prettier**: 580 files, one command, no hand edits:
   `cd frontend && npx prettier --write . && npx prettier --write .`. The command runs twice because Prettier is not
   idempotent on one return type in `tests/e2e/helpers/propose_duel.ts` (the first pass leaves it split, the second
   joins it). `format:check` passes after. SHA `711645c8d1cf56d7095c3219fdecd791348d3c98`.
3. **Skip the reformat in blame, and check formatting in make check-fast**: `.git-blame-ignore-revs` naming commit 2,
   `format:check` in `make check-frontend`, `npm run format` in `make fix` (after ESLint's fixes, so layout is always
   Prettier's), docs.
4. **Teach the source-reading tests the formatted layout**: 14 unit tests in 11 files and one e2e spec read source or rendered HTML
   with a pattern that depended on layout; eight `/* prettier-ignore */` lines in `app.css` (replaced in commit 6).
5. **Hand-over note** (this file) and the deleted tracker item.
6. **Put app.css's long token comments above their declarations**: replaces those eight ignores, and two more split
   declarations a reviewer found (`--color-surface-hover`, `--color-border-control-hover`).
7. **Turn `no-unexpected-multiline` back on after the prettier preset** (a bug rule `eslint-config-prettier` lists as safe).
8. **Narrow `.prettierignore`**: only `scripts/og-image/card.html` stays ignored; `shots/` and `playwright/.cache/` added
   (Prettier does not read the root `.gitignore` from `frontend/`).
9. **Format `scripts/og-image/render.mjs`**: reformat only, SHA `bd5f816b1a5e1010b868948c5dd59b8f8a9fe02f`, also named in
   `.git-blame-ignore-revs`.
10. **Self-test the closing-brace `copy-keeps` path** in `watchingColour`'s scanner, and a `docs/DEVELOPMENT.md` line that
    `format:check` may need a second `format` pass.

### The one place Prettier's output was bad

A long trailing comment made Prettier split `--color-accent: var(--gold-400); /* ... */` into a three-line `var(`
(ten tokens in `app.css` in all). The token tests read that as a different value. First fixed with
`/* prettier-ignore */` (commit 4); a review preferred no special cases, so commit 6 moves each long comment onto its
own line above its declaration, which leaves Prettier nothing to wrap and no ignore in `app.css`. If a future token with
a long trailing comment does the same, a token test goes red; put the comment above it.

### Does the reformat change what is drawn?

Whitespace in `.svelte` markup is rendered, so this was checked three ways, all against `main`'s own build
(commit 1's tree) and this branch's, on one private database:

- **Compiled output, every `.svelte` file (251 files, client and server).** Compiled each before and after and
  compared with whitespace collapsed (the browser collapses it). 6 files differ:
  - `PlanPanel.svelte`: whitespace-only text nodes now sit between the two `.rule` spans and the `<h3>` in
    `.track-name`. **Not visible**: `.track-name` is `display: flex`, which does not draw whitespace between items.
    Left as Prettier wrote it; no `prettier-ignore` was needed.
  - `rumors/PickOptions.svelte`: Svelte used to share one template between two branches, and now holds two. The
    rendered text is identical (it trims whitespace inside the `<strong>`).
  - `+layout.svelte`, `profile/+page.svelte`, `table/[id]/+page.svelte`: a code comment moved. Nothing rendered.
- **The shipped stylesheets**: all 42 built `.css` files are byte-identical to `main`'s (class hashes aside).
- **Pixels, at 375px.** 64 games and pages, 166 player-views (each player's own screen), 604 screenshot pairs,
  every pair compared pixel by pixel in the same browser: the 12 plans each in pre-roll, forced make and forced
  mar (Make War and Liaise at their delay reveal), the lobby, prologue, prologue closing, main event at rows 1, 3,
  9 and 13, 2-player and 4-player tables, a crowned table, an open scene, the row 7 ending vote, the Shake-Up
  rolling and spending, and the ended screen, and the login, signup, locked-out, reset-password, join, profile,
  home and style-guide pages. Each Play pane was shot collapsed and with every disclosure row opened, and for the
  full-flow games also the Public Record and Chat tabs, Rankings, How to play, and every player's retinue sheet.
  **No visible difference.** Four pairs differed by 2–5 pixels at the header's chip strip; running `main`'s build
  against *itself* on the same views gives the same four hits at the same coordinates, so it is that strip's known
  nondeterminism (private memory note), not Prettier. The random example text in suggestion boxes was hidden in both
  builds, since the server draws different examples per page load.
  A negative control (a 1px shift injected into one side only) fails every pair, so the comparison can fail.

No `prettier-ignore` was needed for a visible difference, so there is no such commit.

### Timing

Local, same machine: `npm run format` / `format:check` is about 6–8 s. `npm run lint` is about 31 s, unchanged
from ESLint's note. `make check-fast` is 76 s end to end, the same as ESLint's note. CI's `check-fast` step is not
measured yet; Prettier's check is under 10 s of it.

## How it was verified

Against this worktree's code:

- `make check-fast`: exit 0 (76 s). `make build`: exit 0.
- **The check bites**: a mis-formatted `src/lib/zzbad.ts` failed `make check-frontend` at `prettier --check`;
  `make fix` rewrote it; file removed.
- `npm run test:unit`: 187 files, 3,784 tests, passed. Before commit 4, 14 unit tests in 11 files and one e2e spec failed (listed in its
  message). `watchingColour` still bites: removing one `copy-keeps` marker fails it.
- Playwright, full suite, against this worktree's own build and server (private database, port 8173): **352 of 353
  passed** (7.3 min, one worker). The one failure, `seek_answers.spec.ts` "seek answers mar: Stepper picks…", was
  Prettier's doing: the spec matched a sentence with `getByText(regex)`, which reads raw text, and Prettier wrapped the
  sentence. It now allows `\s+` between the words (commit 4), and the whole `seek_answers.spec.ts` file passes
  (10 of 10). I did not re-run the other 342 specs after that one-spec change.
- The compiled-output and CSS comparisons and the 604 screenshot pairs above.

Not run: `make test-integration` (no Go changed).

## Behaviour changes to look at before merging

None intended; the evidence above is that none are visible. The place to look if one slips through is whitespace
around an inline element or an `{#if}` in `.svelte` markup, where Prettier may add or remove a space between words;
`<!-- prettier-ignore -->` on the line above keeps a line as written.

**Merge order, and never rewrite this branch.** `.git-blame-ignore-revs` names the reformat commit by SHA.

- The SHA survives onto `main` only because PRs merge with a merge commit, which keeps the branch's commits.
- **This branch takes `main` by merging (`git merge origin/main`), never by rebasing, squashing or amending.** Any of
  those changes `711645c8`'s SHA and leaves the blame file pointing at nothing. Add commits on top. (This is the one
  PR where the usual rebase habit is wrong.)
- If it is ever rebased anyway: re-run the reproducibility check (`git archive` commit 1 and the reformat commit,
  run the command over the first, `diff -r` against the second) and re-point `.git-blame-ignore-revs` at the new SHAs.
- #332 edits one line of the Makefile's `vet` target, which may conflict with this branch's Makefile lines. If it
  merges first, merge `origin/main` into this branch; if this merges first, #332 rebases as usual.

Every other open frontend branch conflicts with this one (nearly every frontend file changed). Each rebases after it
lands (`git fetch && git rebase origin/main`), and for a conflict in a formatted file takes `main`'s side and runs
`cd frontend && npx prettier --write .` over their own edits (re-applying them by hand is the safe route for a small
diff).

## Open questions for the owner

None.

## Noticed, not fixed

- A fresh worktree's `npm run lint` fails with three "unused eslint-disable" errors in `src/routes/+page.svelte`
  until `svelte-kit sync` has run (the type-aware `no-navigation-without-resolve` rule needs the generated route
  types). `make check-frontend` runs `svelte-check` first, which syncs, so `make` is fine; only a bare `npm run lint`
  in a fresh checkout hits it. Not caused by this work: it reproduces on commit 1's tree.
