---
title: "Later: TypeScript 7, when typescript-eslint supports it"
order: 300
---

TypeScript 7 is the compiler ported to Go, with a new programmatic API. Checked
on 2026-12-23, when 7.1.2 was the latest release: only our linting still blocks
it. The owner chose to stay on TypeScript 6 until that changes.

- **typescript-eslint is the blocker.** 8.77.0, the latest, still peers
  TypeScript `>=4.8.4 <6.1.0`. Since 8.73.0 it has an opt-in TS 7.1 mode,
  `projectService: { EXPERIMENTAL_backend: 'tsgo' }`, which is not enough yet:
  - It still needs TS 6 installed as `typescript`, with 7.1 beside it as
    `@typescript/native`. A maintainer called it "not yet ready for use" on
    2026-11-10 (typescript-eslint issue #13181).
  - Issue #13375, open: it reports positions in a content mapper's output, not
    in the linted file. That may affect `.svelte` files; we haven't tried it.
  - Issue #10940 is the one to watch for full support.
- **svelte-check no longer blocks.** It accepts TypeScript `^7.1.0` since 4.8.0
  (2026-12-11), whose release notes call the support experimental. TS 7.0 is
  not in its range.
- **SvelteKit** (3.5 and 3.7.0 checked) accepts TS `^6 || ^7.1`.

None of this was run on our code with TS 7 installed. Ways round the wait, none
chosen:

- Keep TS 6 for linting and run svelte-check on 7.1. The gain is speed: on
  2026-12-05, `svelte-check --tsgo` with `@typescript/native-preview` beside
  TS 6 gave the same results as plain TS 6, in about 3.4 s instead of 8.1 s.
  The cost is two compilers to keep in step.
- Move type-aware linting to oxlint's `tsgolint`, which is built on TS 7. Its
  `.svelte` support is unproven.

Done when typescript-eslint, or whatever runs our three type-aware rules by
then, supports TS 7.1 without TS 6. Then remove the `typescript` ignore rule in
`.github/dependabot.yml`, bump, revisit the type-aware block in
`frontend/eslint.config.js`, run `make check-frontend`, and fix the stricter
distributive-conditional-type errors the 7.1 notes describe. TS 7 also
regenerates its DOM types.

This edits `frontend/package.json` and its lockfile, so never run it alongside another frontend item, including the other later items.
