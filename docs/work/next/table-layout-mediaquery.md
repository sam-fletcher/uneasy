---
title: "Table layout: read the breakpoints through Svelte's MediaQuery"
order: 105
after: next/lint-prettier.md
---

`frontend/src/lib/tableLayout.svelte.ts` keeps `tableLayout.mode` in a
`$state` and copies `matchMedia` into it from `change` listeners. The page
wires those listeners up in `onMount(() => watchTableLayout())`
(`routes/table/[id]/+page.svelte:999`). Svelte's `MediaQuery` class
(`svelte/reactivity`) does the listening itself and only while something
reads it, so the module can be:

```ts
const two = new MediaQuery(twoColumnQuery);
const three = new MediaQuery(threeColumnQuery);
export const tableLayout = {
	get mode(): LayoutMode { return three.current ? 'three' : two.current ? 'two' : 'phone'; },
};
```

- Delete `watchTableLayout` and its import and `onMount` in the table page.
  The other readers (`RetinueSheet.svelte`, `components/table/panes.ts`)
  read `tableLayout.mode` and shouldn't change. Check that with a grep.
- Keep the file's header comment true: the first paint must still be the
  right layout, with no flip on mount.
- `components/table/shell.test.ts:205-248` stubs `window.matchMedia`. Keep
  the first test. Rewrite the second as "follows the viewport": the cleanup
  half goes, because nothing needs stopping any more. **Check this:** which
  build Vitest resolves `svelte/reactivity` to. The server build's
  `MediaQuery` only ever returns its fallback, so if the unit project uses
  server conditions, the test needs the browser build for this file or a
  different seam. Say which in the PR.
- Leave `lib/reducedMotion.ts` alone: it is read outside components too.

Done when `make check-fast` is green, the test above fails if `mode` is
hard-coded, and 375px, 800px and 1200px screenshots of a table show the
same layout before and after. Settled work: Haiku at high.
