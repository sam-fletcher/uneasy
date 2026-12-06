# Table layout: read the breakpoints through Svelte's MediaQuery

## What changed and why

- `frontend/src/lib/tableLayout.svelte.ts`: the module used to copy
  `matchMedia` into a `$state` from `change` listeners that the table page
  started in `onMount` (`watchTableLayout`). It now makes two `MediaQuery`
  objects from `svelte/reactivity` at load, and `tableLayout.mode` is a getter
  that reads them. Svelte listens to the viewport only while something reads
  `mode`, so nothing has to start or stop the watch. `watchTableLayout` is gone.
- `frontend/src/routes/table/[id]/+page.svelte`: removed the
  `watchTableLayout` import and its `onMount`. The `tableLayout` import and the
  `$derived` that reads `mode` stay.
- `frontend/src/lib/components/table/shell.test.ts`: the `tableLayout` block
  keeps its breakpoint case and its second case is now "follows the viewport
  as it changes", with no cleanup half. The `matchMedia` stub has no listeners
  any more, since nothing subscribes outside a component.
- `lib/reducedMotion.ts`, `RetinueSheet.svelte` and `components/table/panes.ts`
  are unchanged; they only read `tableLayout.mode`.
- The tracker item `docs/work/next/table-layout-mediaquery.md` is deleted.

**Why the test needed a seam.** Vitest loads `svelte` through Node, so
`svelte/reactivity` resolves to svelte's server entry. Its `MediaQuery` never
touches `window.matchMedia` and always returns its fallback (`false`). A probe
test with a stub that matches returned `false`, confirming it. The test now
points `svelte/reactivity` at the browser entry for that block only, with
`vi.doMock` and a path into `node_modules/svelte/src/reactivity/index-client.js`,
so it runs the class a browser runs. No DOM environment is installed, so
`jsdom` or a per-file environment comment wouldn't have worked, and adding a
dependency wasn't warranted for two cases. The path is held in a variable so
TypeScript doesn't type a JavaScript file with no declarations. If a svelte
upgrade moves that file, the test fails loudly, not silently.

**First paint.** The header comment was kept true: both `MediaQuery` objects
are made at module load, before the first render, and `.current` reads the
live `matches`, so the first paint is already the right layout.

**One difference in code.** The old `read()` guarded against a missing
`window.matchMedia`. `MediaQuery` in the browser calls `window.matchMedia`
directly, so that guard is gone. Every browser the app supports has it.

## How it was verified

Against this worktree's own code, with its own server and a private database:

- `make check-fast`: passes (final run, after the last edit).
- The test bites. Hard-coding `mode` to `'phone'` fails both cases (2 of 18).
  Disabling the `vi.doMock` seam fails both cases too, which confirms the seam
  is what makes them meaningful.
- Screenshots of game 1 (Chronicle Histories, row 6, viewed as alice) at 375,
  800 and 1200 px, before and after: the layouts match (three tabs at 375; Play
  and Chat docked at 800; three columns at 1200). Both servers ran against the
  same database. The only visible difference is the unread dot on the Chat tab
  at 375 in the first "before" shot; the later shots show the chat as read. That
  is the read state, not the layout.
- e2e against this worktree's server on :8195: `table_shell.spec.ts`,
  `rankings_sheet.spec.ts`, `chat.spec.ts` and `propose_decree.spec.ts` pass
  63 of 63.
- `make test-integration` on a fresh private database
  (`uneasy_claude_fervent_yalow_873f0b_it`): passes.

**Not run:** the rest of the e2e suite, including `finished_lines.spec.ts` and
`profile_tables.spec.ts`, which matched the grep for layout-related specs but
were not in the chosen set. A real phone wasn't used.

**An earlier failed run, explained.** My first integration run used the same
private database as the e2e server, which was writing games while the suite
TRUNCATEs its database. It failed with log-coverage errors in `handler`. A rerun
on its own database passed, and no code was changed between the two runs. Keep
the two suites on separate databases.

## Behaviour changes to look at before merging

- None intended. `mode` now updates through `MediaQuery`'s `change` listeners
  while a component reads it, instead of through the page's `onMount`. That also
  means the table page no longer does anything on mount for layout.
- The unit test now depends on the layout of `svelte/src/reactivity/` (see
  above).

## Open questions for the owner

None.

## Noticed, not fixed

- `finished_lines.spec.ts` and `profile_tables.spec.ts` match the layout grep
  but were not run here. Worth one run in the nightly, if they aren't already.
