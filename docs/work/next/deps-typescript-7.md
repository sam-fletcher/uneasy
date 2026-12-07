---
title: "Later: TypeScript 7, when svelte-check supports it"
order: 300
after: next/lint-prettier.md
---

TypeScript 7 is the compiler ported to Go, with a new programmatic API. On
2026-12-05 our toolchain could not use it:

- **svelte-check 4.7.9** peers TypeScript `^5 || ^6`. Under TS 7.0.2 and the
  7.1 RC it crashes on load (`Cannot read properties of undefined (reading
  'newLine')`). The work is tracked in sveltejs/language-tools: PR #3111
  (content mappers, merged 2026-11-04) and issues #3063 and #3250. The PR
  says svelte-check support will be a separate PR.
- **typescript-eslint** has no TS 7 support. Its type-aware rules need the
  old JS API (typescript-eslint issue #13294 and PR #13299). Options when the
  time comes:
  - wait for typescript-eslint
  - Microsoft's `@typescript/typescript6` alias
  - move type-aware linting to oxlint's `tsgolint`, which is built on TS 7.
    Its `.svelte` support is unproven.
- **SvelteKit 3.5** accepts TS `^6 || ^7.1`, so it is not the blocker.
- **Meanwhile:** with TS 6 installed, `@typescript/native-preview` plus
  `svelte-check --tsgo` ran on our code with the same results as plain TS 6,
  in about 3.4 s instead of 8.1 s. It's experimental. A cheap speed-up for
  the check loop if it proves stable, but don't depend on it.

Done when a released svelte-check declares TS 7 and our type-aware lint has a
TS 7 path. Then remove the `typescript` ignore rule in `.github/dependabot.yml`, bump, run `npm run check`, and fix the stricter
distributive-conditional-type errors the 7.1 notes describe. TS 7 also
regenerates its DOM types.

This edits `frontend/package.json` and its lockfile, so never run it alongside another frontend item, including the other later items.
