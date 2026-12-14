---
title: "Checks for frontend traps the docs only describe"
order: 316
---

Each of these is written down as prose, and each could be a cheap test or lint
rule that holds every time instead. Found while moving Claude's memory into the
repo; none exists today. Any one can land alone.

- **A component class that shares a name with a `shared/*.css` class.** A Vitest
  that collects the class selectors in `frontend/src/lib/components/shared/*.css`
  and fails when a component's `<style>` defines a rule for one of them. The trap
  is in `docs/style/components/README.md`.
- **A prop named `state`.** The Svelte compiler already warns
  (`store_rune_conflict`), but nothing fails on a warning. Try ESLint's
  `svelte/valid-compile`, or `svelte-check --fail-on-warnings`, after counting
  what each surfaces today.
- **A split panel missing from `STEP_FOLDERS`.** In `planPanelsA.test.ts` and
  `planPanelsB.test.ts`, fail when a listed panel has a sibling folder of step
  components with no entry; without one, every rule passes vacuously.
- **`getByText` with a regex holding a literal space.** An ESLint
  `no-restricted-syntax` rule in `tests/e2e/**`: the regex reads the raw DOM text,
  which keeps Svelte's line breaks (`docs/development/e2e-tests.md`).
- **An animation without a reduced-motion guard.** A Vitest that scans
  `frontend/src` for `@keyframes`, `animation:` and `transition:` and requires a
  `prefers-reduced-motion` guard in the same file (`docs/style/motion.md`). All
  twelve such files pass today; only `ChecklistRow.test.ts` checks one.
