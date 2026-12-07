# Hand-over: Dependabot version updates

## For the owner

- **Dependabot starts opening PRs within a day of merge.** Expect one grouped
  PR each for npm, Go modules and GitHub Actions (minor and patch), plus one PR
  per major, and monthly Docker PRs. Each release waits seven days before it is
  proposed.
- **The coordinator reviews them like any draft** (the `review-pr` flow), then
  marks them ready for you. Node and Postgres majors are not proposed, and neither
  are Go releases from the `golang` image; those stay a deliberate move, because
  each moves `go.mod`, `package.json` or the Dockerfiles with it.

## What changed and why

- **`.github/dependabot.yml`** (new), version 2, five entries:
  - `npm` in `/frontend`, weekly; `gomod` in `/`, weekly; `github-actions` in `/`,
    weekly. Each has one group for minor and patch updates. Majors stay ungrouped.
  - `docker` in `/` (reads `Dockerfile` and `Dockerfile.dev`), monthly.
  - `docker-compose` in `/`, monthly. Dependabot's `docker` ecosystem does not read
    `docker-compose.yml`, so `postgres:17-alpine` and `node:24-alpine` there need
    their own entry.
  - Ignores: `@types/node` semver-major (npm); `node` semver-major (both docker
    entries); `golang` semver-major and semver-minor (`docker`; Go's releases are
    1.x, so a new Go release is a minor bump, and it moves `go.mod` by hand); `node`
    semver-major and `postgres` semver-major (`docker-compose`).
  - `open-pull-requests-limit: 5` on every entry; commit prefix `deps(<ecosystem>)`.
  - No `labels:`. Dependabot adds its own `dependencies` label.
  - **`cooldown: default-days: 7` on every entry**, which was not in the brief. zizmor's
    `dependabot-cooldown` audit flags each entry without it, and zizmor only audits
    `dependabot.yml` when it is given `.github`. A week's wait also guards against a
    release that is compromised and pulled within days. Remove it to drop the wait.
- **`Makefile`**: `lint-repo` and `zizmor-online` now run zizmor on `.github`, not
  `.github/workflows`, so `dependabot.yml` is audited too. The `lint-repo` comment
  says so.
- **`docs/DEVELOPMENT.md`**: a new `## Dependency updates` section, between "Test
  health" and the sqlc section (away from the Node section another session is
  editing). It covers what is automated, what stays manual (the Node, Go and
  Postgres majors, and the Makefile tool pins), and the update-banner check for a
  `@sveltejs/kit` bump.
- **Tracker**: `docs/work/next/deps-dependabot.md` deleted.

## CI on Dependabot PRs

Checked, no change needed. `ci.yml` reads no secrets, and it is the workflow that
runs on Dependabot's pull requests. `e2e-nightly.yml` also has a `pull_request`
trigger, but only as a self-test when its own file changes, which Dependabot never
does. The `zizmor online audits` step passes
`github.token`, which Dependabot-triggered runs still get, read-only. Zizmor only
reads from the API, so read-only is enough. `db-backup.yml`'s secrets are used
only on its schedule and `workflow_dispatch`, never on a PR. No
`pull_request_target` was added.

## How it was verified

- `make lint-repo`: passes. This includes zizmor over `.github` with the new
  `dependabot.yml` (no findings), actionlint, shellcheck and ruff.
- The file parses as YAML, and zizmor parses it, which checks structure.
- **Dependabot's JSON schema:** validated by the reviewer of this PR against the
  bundled schema and the live schemastore copy, and it passed. I did not re-run it
  myself: the install that would have run it was blocked earlier in this session,
  and I did not try another route.
- `make lint-repo` passes on this branch, and so does `make check-fast`.
- Not verified: that Dependabot actually opens its PRs, which can only be seen after
  merge. Also not verified: whether the `gomod` ecosystem moves the `go` line in
  `go.mod` when a module update needs a newer Go. Check the first Go PR.

## Behaviour changes to look at before merging

- Dependabot will open PRs after merge (see For the owner).
- The `golang` image's minor bumps are ignored, so a new Go release arrives only
  as a hand-made change to `go.mod`, both Dockerfiles and CI's `setup-go` together.
- zizmor now also reads `.github/dependabot.yml`, so a future bad entry fails
  `lint-repo` and the CI `lint` job.

## Open questions for the owner

- Keep the seven-day cooldown? It was added to satisfy zizmor, not in the brief.
  Removing it means changing `dependabot.yml` and accepting zizmor's
  `dependabot-cooldown` finding, or adding a `zizmor` ignore.

## Noticed, not fixed

- Nothing.
