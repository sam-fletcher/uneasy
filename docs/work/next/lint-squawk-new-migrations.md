---
title: "Lint new migrations with squawk"
order: 49
after: next/deps-postgres-17-dev-ci.md
---

Production applies migrations automatically when the server starts, so a
migration that locks a table or breaks running code goes live with no human
step. squawk catches that class of mistake.

- Lint **only `.up.sql` files a PR adds or changes**. The dry run on all 70
  applied migrations gave 968 findings. They're history and can't usefully
  change. In CI, `git diff --name-only --diff-filter=AM <base> HEAD --
  'db/migrations/*.up.sql'` gives the list.
- Install squawk as a pinned release binary at an absolute path, with a
  version guard, the way `lint-install` installs golangci-lint. Not the
  `squawk-cli` npm package: that would put it in `frontend/package.json` and
  into the frontend track's lockfile chain. Keep the rule list in a config
  file. Enable the rules
  that matter on a small live database: `adding-not-nullable-field`,
  `adding-required-field`, `ban-drop-column`, `ban-drop-table`,
  `ban-drop-not-null`, `renaming-column`, `changing-column-type`,
  `disallowed-unique-constraint`, `ban-truncate-cascade`.
- Switch off the noise for this app's size: the timeout rules,
  `prefer-robust-stmts`, `prefer-bigint-over-smallint`, `prefer-identity`.
- Also switch off `require-concurrent-index-creation`. golang-migrate runs
  each file as one multi-statement exec, where `CREATE INDEX CONCURRENTLY`
  likely fails (not tested).
- A deliberate drop then carries an inline ignore with a reason, which
  documents it for review.

Verify: a throwaway migration that adds a `NOT NULL` column without a default
fails the check; the real tree passes.
