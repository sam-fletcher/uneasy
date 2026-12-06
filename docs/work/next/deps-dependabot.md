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
- `github-actions`, weekly, grouped. It keeps the SHA pins from
  `next/deps-actions-and-small-linters.md` current.

Majors stay ungrouped, so each one arrives as its own PR. Turn this on after
all three tracks: the `after:` line can name only one item, so also check
that `next/deps-golangci-2-15.md` (the Go track's last item) and
`next/lint-squawk-new-migrations.md` (the tooling track's last) are gone.
Otherwise its PRs collide with the items' lockfile, `go.mod` and workflow
changes. Its PRs then go through the normal review: the coordinator treats a
Dependabot PR like a work session's draft.
