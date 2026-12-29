---
title: "The recurring bug shapes list is full: split it"
order: 346
---

`docs/decisions/recurring-bug-shapes.md` is 17 bytes under `make docs-check`'s limit, so the next shape anyone adds
fails CI. Split it as the check says (one file per section, each with a line in the folder's index), keep the links
that name it working, and add this shape under **Client**:

- **Hidden text in a scrolling box that isn't positioned makes the page taller than the screen.** `.sr-only` and its
  like are `position: absolute`, so the box neither scrolls nor clips them: they stick out below, where nothing shows.
  An iPhone's keyboard finds it: Safari pans by the extra too, leaving a blank band under the chat's message box, and
  leaves the table scrolled up after the keyboard closes. A pane's scroller is `position: relative`, and
  `table_page_height.spec.ts` asks that the document is no taller than the viewport; a new pane or phase goes in it.
