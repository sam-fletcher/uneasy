# The Bash allowlist (`.claude/settings.json`)

Conventions for the `permissions.allow` entries in `.claude/settings.json`.
Read them before adding, widening or removing one. They live here rather than
in `CLAUDE.md`, which every session loads, because only a session editing the
allowlist needs them.

- Use the prefix form: `Bash(cmd subcmd:*)`, not `Bash(cmd subcmd *)`.
- Match the command family, not specific flags or test names.
  `Bash(go test:*)` covers any go test invocation — don't enumerate per-test
  entries.
- Read-only utilities (`grep`, `sort`, `ls`, `find`, `head`, `tail`, `echo`)
  are safe to allow broadly with `:*`.
- Anything that mutates external state (deploys, DB writes outside the test
  DSN) stays out of the allowlist so it prompts. The commit-to-PR flow is
  the exception — `git commit`, `git fetch`, `git rebase`, `git push` and
  `gh pr create/ready/edit/comment` — because the guard hook blocks what
  in it could reach `main` (a merge, a push to `main`, a commit made on
  `main`, or a merge smuggled in through `rebase --exec` or
  `--upload-pack`), branch protection backs it up, and the owner still
  merges.
- **`permissions.deny` is for what can't be taken back,** or hurts another session: no
  allow entry gets past it. `pkill` and `killall` stop every session's server,
  `docker compose down -v` and removing the `uneasy_postgres_data` volume erase the local
  databases, and `.env` holds real keys. These catch slips, not every route: a rule
  matches a command's text, also inside `&&`, a loop or `$(…)`, but not inside a script,
  `sh -c '…'` or behind a full path (`/usr/bin/pkill`), and `grep -r` or
  `docker compose config` can still show what's in `.env`.
- Deny rules use `Bash(cmd *)`, which can also hold a `*` in the middle.
- Per-machine entries go in `.claude/settings.local.json`, which is
  gitignored.
