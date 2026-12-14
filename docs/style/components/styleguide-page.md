# The styleguide

`/dev/styleguide` (`frontend/src/routes/dev/styleguide/`) shows every token and
every [shared piece](README.md), in each state, at any width. It is built to stay true:

- It imports the **real components and stylesheets**, never copies, so a
  restyled piece restyles the page.
- Every token value and contrast ratio is **measured from the browser** at
  render time. `tokens.ts` holds only names and one-line jobs, and
  `styleguide.test.ts` fails if a text, gap or radius token exists in `app.css`
  but not on the page, or the reverse.
- It ships to the live site but **nothing links to it** (a test enforces that),
  it carries a `noindex` meta tag, and it holds no game data or rule text.

When you add a shared piece, add it to the page in the same PR. Hover and focus
can't be frozen in a still, so they are described in a caption; tab or hover to
see them.
