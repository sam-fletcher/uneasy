---
title: "Add ESLint to the frontend, tuned for the bugs agents make"
order: 90
after: next/deps-sveltekit-3-cleanup.md
---

The frontend has type checking (`svelte-check`) and no linter. The rules
below were chosen for the agents who write the code: catch what breaks
silently, keep false positives rare (decided 2026-12-05). This comes after
kit 3 and TS 6, so the type-aware rules and the typed-route rule work from the
start.

Packages: `eslint`, `typescript-eslint`, `eslint-plugin-svelte`, flat config,
exact versions. The dry run used ESLint 10.16, typescript-eslint 8.74 and
eslint-plugin-svelte 3.24. typescript-eslint supports TS `<6.1`.

- **Base:** `typescript-eslint` `recommended` + `eslint-plugin-svelte`
  `recommended`. The dry run on 2026-12-05 gave 224 findings in 104 files.
  - **Fix in this PR:**
    - `no-unused-vars` (72): real dead imports, which `svelte-check` doesn't
      flag. For example, `RankingCategory` in `src/lib/api/plans.ts`.
    - `svelte/require-each-key` (48).
  - **Enable `svelte/prefer-svelte-reactivity`** (24 hits). Mutating a plain
    `Map` or `Set` and expecting the screen to update is the commonest Svelte
    5 agent bug. Where a plain one is right, give the line a disable comment
    saying why.
  - **Enable `svelte/no-navigation-without-resolve`** (22 hits). With kit 3's
    typed routes, `resolve()` turns a link to a renamed route into a compile
    error.
  - **Off:**
    - `svelte/no-useless-mustaches`: cosmetic, mostly `{' '}` spacers.
    - `no-unused-expressions`: its hits are deliberate ternaries.
- **Three type-aware rules only:** `no-floating-promises` (52 hits),
  `no-misused-promises`, `await-thenable`. They catch a forgotten `await` in
  WebSocket and fetch code.
  - The full `strictTypeChecked` set gave 4,121 findings, mostly
    `no-unsafe-*` from untyped `res.json()` in specs. Not worth it.
  - The type-aware pass took about 46 s with the full set. Measure the
    three-rule cost. It must run in CI, and CI runs only `check-fast`. If it
    is too slow for `check-fast`, add it to CI as a separate step instead.
- **Require a reason on every disable comment**
  (`@eslint-community/eslint-comments`, `require-description`), as golangci
  does for `nolint`. A suppression then tells the next agent why.
- Wire `npm run lint` into `make check-frontend`, and `eslint --fix` into
  `make fix`. `next/deps-actions-and-small-linters.md` creates `make fix`;
  create it here if that hasn't landed.
- Keep the config's TS 7 path in mind. typescript-eslint has no TS 7 support
  yet (see `next/deps-typescript-7.md`).

Verify: `make check-fast` clean; a deliberately floating promise and an
unused import each fail it.
