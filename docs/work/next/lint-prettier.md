---
title: "Format the frontend with Prettier, in one reformat PR"
order: 100
after: next/lint-eslint.md
---

The frontend has never been formatted, and each session writes slightly
differently. For parallel agents that means whitespace noise in diffs and
conflicts, and reviews that wade through it. A formatter ends it. Decided
2026-12-05.

- `prettier` + `prettier-plugin-svelte`, exact versions (formatter output
  shifts between minors).
- Use the style closest to the code today, to keep the diff smallest. On the
  dry run that was tabs, single quotes, width 120, `arrowParens: "always"`,
  `trailingComma: "all"`, and it still changed 568 of 689 files.
- Add `eslint-config-prettier` last in the ESLint flat config, and the
  Svelte plugin's prettier preset.
- **Two commits:**
  1. The reformat only: one command, no hand edits.
  2. Add `.git-blame-ignore-revs` at the repo root, naming commit 1's SHA, so
     GitHub's blame skips it.

  PRs merge with merge commits, so the SHA survives onto `main`. Wire
  `format:check` into `make check-fast` and `prettier --write` into
  `make fix` (create the target if it doesn't exist yet).
- **Timing:** land it alone, when no other frontend PR is open. Nearly every
  frontend file changes, so any open frontend worktree must rebase straight
  after. The coordinator announces it.

Verify: `make check-fast`, `make build`, the unit suite and the full e2e
suite.

A formatter shouldn't change behaviour, but in `.svelte` markup whitespace is
rendered. Reflowing inline text around `{#if}` blocks and inline elements can
add or remove a visible space. So also screenshot every screen at 375px from
`main`'s build and this branch's build, against the same database and the same
parked games, and diff them. Any visible difference means a markup line needs
`<!-- prettier-ignore -->` or a rewrite.
