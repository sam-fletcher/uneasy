# CI: lint and integration as parallel jobs

## What changed and why

`ci.yml` ran one job, `check`: `make check-fast`, then the integration suite,
then the zizmor and govulncheck steps, so each PR waited for their sum. It is
now three jobs:

- `lint`: the docs-only check, Go and Node setup, the tool installs,
  `make frontend`, `make check-fast`, the "No unfixed lint or go fix changes"
  guard, then zizmor online and govulncheck (still last, so a new advisory
  can't skip the guard).
- `integration`: the Postgres service, `make frontend`,
  `make test-integration`. It keeps `make frontend` because
  `go test -tags=integration ./...` also runs cmd/server's ordinary tests,
  which read the embedded frontend and fail with no build.
- `check`: `needs: [lint, integration]`, `if: always()`, fails unless both
  results are `success`.

**Why `check` is a third job, not one of the two.** The brief's options were
to keep `check` on one job and have the owner add the other in settings. Until
that is done a lint failure would not block a merge, because the new job
isn't required yet. With an aggregator the required name never changes, so no
settings change is needed, and a future job joins `needs` instead. `always()`
matters: a required job that is *skipped* (because a `needs` failed) counts as
passing. The cost is one more runner start (about 5 s) after the slower job.

**Docs-only short-circuit.** Each job runs the same `git diff` step itself,
rather than a shared `scope` job whose runner start-up (10+ s) both would
wait for. The two copies are marked "change both together". On a docs-only
PR, `lint` runs the docs checks and `integration` skips every step after
checkout, so both still report and `check` passes.

`docs/DEVELOPMENT.md` now says how CI is shaped and why `check` is the
required name.

## How it was verified

- `make lint-repo` (actionlint, zizmor offline, shellcheck, ruff): clean,
  locally.
- This PR's own run
  ([47708540636](https://github.com/sam-fletcher/uneasy/actions/runs/47708540636)):
  `lint` and `integration` both started at 22:11:26 and ran side by side;
  `check` started at 22:15:31 and the run ended 22:15:34 (4 m 11 s). CI's own
  zizmor-online and govulncheck steps passed.
- Docs-only: a throwaway PR (#341, base this branch, one line added to
  `docs/work/README.md`, since closed with its branch deleted). Run
  [47708575862](https://github.com/sam-fletcher/uneasy/actions/runs/47708575862):
  `lint` ran "Docs checks" and skipped every Go step; `integration` skipped
  setup-go, setup-node, `make frontend` and the suite; `check` passed.
- Failing job: a second throwaway PR (#346, based on `main` so branch
  protection applied; closed with its branch deleted) put `- run: exit 1`
  first in `lint`. Run
  [47713049737](https://github.com/sam-fletcher/uneasy/actions/runs/47713049737):
  `lint` **failure** (5 s), `integration` success, `check` **failure** (2 s,
  not skipped). `gh pr checks` showed `check` as failing, and branch
  protection's required contexts on `main` are exactly `["check"]`.

### Timing

| Run | check-fast | integration | Job / wall time |
|---|---|---|---|
| main, #335 merge | 2:03 | 5:46 | 8:28 (sequential) |
| main, #333 merge | 2:46 | 5:52 | 9:47 |
| main, #331 merge | 2:39 | 7:47 | 11:16 |
| main, #339 merge | 2:17 | 8:57 | 12:05 |
| **this PR (parallel)** | 2:57 (lint job 3:37 in all) | 3:20 (job 4:04 in all) | **4:11** |

The new wall time is the longer job plus about 20 s, instead of their sum.
One sample, and integration happened to be fast in it (3:20 against 5:46–8:57
on main), so don't read the 4:11 against those 8–12 minute runs as the whole
saving. The like-for-like figure is this run's two jobs back to back: about
7:41 against 4:11.

## Behaviour changes to look at before merging

- **Check names.** The PR now reports `lint`, `integration` and `check`.
  `check` is the same name branch protection requires, and it is the only one
  that needs to stay required. It has `permissions: {}`, since it reads nothing.
- **Merging with #321** (Postgres 17): it edits the `image:` line of the
  service in `ci.yml`, which moved into the `integration` job here. Whichever
  merges second has a one-line conflict.

## Open questions for the owner

None.

## Noticed, not fixed

- `docs/work/next/deps-postgres-17-dev-ci.md` points at `ci.yml:27` for the
  Postgres image. It is now in the `integration` job. Not my file to edit.
- Integration is the long pole (3–9 min, bimodal) and `lint` finishes in
  about 3.5 min, so the next saving is splitting the integration packages
  across two jobs, each with its own database. That is a new item, not this
  one.
