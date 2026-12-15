---
title: "Lint a literal space in the e2e matchers' regexes too"
order: 317
---

`eslint.config.js` fails a regex holding a literal space in `getByText`,
`hasText` and `hasNotText`, because Playwright matches a regex against the raw
DOM text, line breaks included. `toHaveText` and `toContainText` do the same, and
lint passes them. Seen in a browser: on `<p>calling\n higher</p>`,
`toContainText(/calling higher/)` does not match and
`not.toContainText(/calling higher/)` passes.

Extend the rule to both, array arguments included, and write `\s+` in the calls
it then flags (about 50 across 23 specs; the negated ones, which could pass
for nothing, are already done). `getByLabel` reads raw text too and has no
spaced regex today, so it can join the rule for free.

The selectors and their made-up cases are in `frontend/eslint.config.js` and
`frontend/src/lib/e2eRegexRule.test.ts`. Run every spec you edit: a positive
assertion that fails after the change was never at risk, but one that starts
failing shows a real difference between the text and what the spec expected.

The rule also misses these ways of writing a spaced pattern, in the calls it
already covers. All four lint clean; no spec is known to use them:

- `RegExp('a b')` without `new`;
- a concatenated pattern, `new RegExp('a ' + name)`;
- a ternary, `getByText(flag ? /a b/ : /c/)`;
- a quoted key, `{ 'hasText': /a b/ }`.

Done when lint fails a literal space in all of these and the edited specs pass.
