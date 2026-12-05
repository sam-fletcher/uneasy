---
title: "Later: try knip for unused frontend files, exports and dependencies"
order: 310
after: next/lint-prettier.md
---

Agents refactor often and leave dead exports and files behind. ESLint's
`no-unused-vars` sees only within a file. knip finds unused files, exports
and `package.json` dependencies across the whole frontend: the counterpart of
the Go `deadcode` make target. It wasn't in the 2026-12-05 dry runs.

Try it on a scratch copy. Count its findings and judge the noise, since
SvelteKit route files and `.svelte` components need its Svelte plugin. Add it
only if most findings are real.

This edits `frontend/package.json` and its lockfile, so never run it alongside another frontend item, including the other later items.
