---
title: "Dependabot version updates, grouped, so upgrades don't pile up again"
order: 120
after: next/lint-prettier.md
---

Dependabot sends security alerts today, but no version updates, so upgrades
waited until this sweep. Add `.github/dependabot.yml`:

- `npm` in `/frontend`, weekly, minor and patch grouped into one PR.
- `gomod` in `/`, weekly, grouped.
- `docker` (the Dockerfiles; check whether it reads `docker-compose.yml`),
  monthly.
- `github-actions`, weekly, grouped. It keeps the workflows' `uses:` SHA pins
  current (the actions-and-small-linters item pinned them). It does not touch
  the Makefile's tool pins (actionlint, zizmor, shellcheck, ruff, govulncheck,
  golangci-lint, deadcode): those stay manual. Dependabot has no way to
  read a version out of a Makefile; Renovate's regex managers can, if the
  manual bumps ever get forgotten.

Majors stay ungrouped, so each one arrives as its own PR. Turn this on after
all three tracks: the `after:` line can name only one item, so also check
that `next/lint-squawk-new-migrations.md` (the tooling track's last) is gone.

Nothing automated covers the update banner: SvelteKit's own version check
(`updated.check()` on focus and `visibilitychange`, since #325) shows only
against a production build. So a PR that bumps `@sveltejs/kit` repeats
#325's deploy check: build twice, swap the server under an open tab,
refocus the tab and see the banner.
Otherwise its PRs collide with the items' lockfile, `go.mod` and workflow
changes. Its PRs then go through the normal review: the coordinator treats a
Dependabot PR like a work session's draft.
