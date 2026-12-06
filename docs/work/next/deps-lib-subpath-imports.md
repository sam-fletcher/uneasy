---
title: "Replace $lib imports with #lib subpath imports"
order: 80
after: next/deps-sveltekit-3.md
---

SvelteKit 3 dropped `$lib`. The kit-3 PR keeps it alive with a `config.alias`
entry, which 3.5 marks deprecated. The lasting form is Node's subpath imports:

- `frontend/package.json`:
  `"imports": { "#lib": "./src/lib/index.js", "#lib/*": "./src/lib/*" }`.
- Rewrite every `$lib/…` import to `#lib/…`, including the ones that aren't
  import statements: `vi.mock('$lib…')` calls and `import('$lib…')` type
  strings in tests (about 7 of each on 2026-12-05). There are about 1,500 across
  410 files (2026-12-05). The kit docs say subpath imports need the file
  extension (`#lib/foo.js` for `foo.ts`), so check how `.ts` and `.svelte`
  targets resolve before scripting it. The trial didn't test this route.
- Drop the alias.

A mechanical PR on its own: a scripted rewrite, nothing else in the diff, so
review is "did the script do only this". It touches most frontend files, so
land it when few frontend PRs are open, and tell open worktrees to rebase.

Verify: `make check-fast`, `make build`, the e2e suite.
