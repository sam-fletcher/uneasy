# Dependencies

## Dependency updates

[.github/dependabot.yml](../../.github/dependabot.yml) makes Dependabot open
version-update pull requests, so upgrades don't wait for a sweep:

- npm (`frontend/`), Go modules and GitHub Actions: weekly. Minor and patch
  updates arrive as one grouped pull request per ecosystem; each major is its
  own pull request.
- The `Dockerfile`s and `docker-compose.yml`: monthly.
- Every entry waits seven days after a release before proposing it (`cooldown`),
  so a compromised release is usually pulled before a pull request asks for it.
- Commit messages read `deps(<ecosystem>): …`.

Dependabot's pull requests get the same CI as any other, with a read-only token
and no secrets. `ci.yml` uses no secrets, so nothing is missing for them. Its
`image` job builds the production `Dockerfile` and starts the result on an empty
database (`make image-check`), so a base-image bump is tested too.
`Dockerfile.dev` is not built there.

**Stays manual.** Dependabot ignores these on purpose:

- **Node.** `frontend/.nvmrc`, `engines`, `node-version` in the workflows, the
  `Dockerfile`'s frontend stage, the `frontend` image in `docker-compose.yml`, and
  `@types/node`. Move them together (see
  [Frontend dependencies and Node](#frontend-dependencies-and-node)).
- **Go.** Every Go release, minor as well as major, moves the `go` line in
  `go.mod`, the `golang` images in `Dockerfile` and `Dockerfile.dev`, and CI's
  `setup-go` (which reads `go.mod`) together, by hand. Dependabot ignores the
  `golang` image's minor and major bumps. Go module updates still arrive as usual.
- **Postgres.** A major needs the dump-and-restore.
- **The Makefile's tool pins** (actionlint, zizmor, shellcheck, ruff, squawk,
  govulncheck, golangci-lint, deadcode). Dependabot cannot read a version out of
  a Makefile. Bump them by hand in the pins at the end of the Makefile.

**A pull request that bumps `@sveltejs/kit`** needs the update-banner check
that no automated test covers. SvelteKit's version check runs only against a
production build, so build the app twice (old and new), swap the server under an
open tab, refocus the tab, and see the banner. This is the deploy check from #325.

## Frontend dependencies and Node

**Node 26 everywhere.** `frontend/.nvmrc` pins it; the production `Dockerfile`'s
frontend stage, the dev `frontend` container and CI (`node-version` in
`.github/workflows/ci.yml`) all use the same major, so CI tests the Node that
ships. `engines` in `frontend/package.json` says `>=26`: npm warns on an older
Node but does not refuse (`engine-strict` is deliberately not set). A move to a
new Node major means editing each of those places, plus `engines`, together.

**`node_modules` follows the lockfile by itself.** Every `make` target that runs
frontend tooling (`frontend`, `check-frontend`, `test-frontend-unit`, `test-e2e`,
and so `check-fast` and `check`) first runs `make frontend-install`. That
compares a hash of `frontend/package-lock.json` with the one the last `npm ci`
left in `frontend/node_modules/.installed`. When they differ — after a `git
pull` that bumped a dependency, in a fresh worktree, or after you delete
`node_modules` — it runs `npm ci`; when they match, nothing happens. Each
worktree has its own `node_modules`, so each installs once. Before this, nothing
refreshed a checkout's `node_modules` after a lockfile bump, so `make check`
could test an older SvelteKit than CI did.

Things worth knowing:

- Force a reinstall with `rm frontend/node_modules/.installed`.
- It is the lockfile's contents that count, not its timestamp. The dev
  container runs `npm install` every time it starts, which rewrites
  `package-lock.json` with the same bytes and a new timestamp; that does not
  trigger a host reinstall.
- `npm install <package>` changes the lockfile, so the next `make` target runs
  one `npm ci` over it. That is intended: the copy you test then matches what
  CI installs.
- The dev containers are otherwise unaffected. A host `npm ci` empties
  `frontend/node_modules` but leaves the directory in place, so the `frontend`
  container keeps seeing its own `node_modules` volume. After a Node major
  changes, recreate that container with `docker compose up -d frontend`. If it
  then misbehaves (the volume can hold packages built under the old Node), run
  `docker compose down`, `docker volume rm uneasy_node_modules`, then
  `docker compose up -d`.

## Frontend dependency security

npm supply chain attacks are a real and active threat (the axios package was
compromised by a North Korea-nexus actor in March 2026 via a hijacked
maintainer account). Three practices are enforced in this project to limit
exposure:

**1. `frontend/.npmrc` sets `save-exact=true`.**
Any `npm install <package>` you run will write an exact version to
`package.json` (e.g. `"vite": "6.0.7"`) rather than a caret range
(`"vite": "^6.0.7"`). Caret ranges allow silent patch-level updates on a
fresh install; exact pins don't.

**2. `package-lock.json` must be committed to git.**
Never add it to `.gitignore`. The lockfile is the actual version lock.
`npm ci` — used in the production Dockerfile — reads the lockfile exactly
and fails if `package.json` and the lockfile are out of sync. This means
what you develop locally is byte-for-byte what gets deployed.

**3. Use `npm ci`, not `npm install`, in any non-interactive context.**
The production `Dockerfile` and CI already do this, and the `Makefile` does it
for you (see above). `npm install` is fine for local dev (adding new
packages, etc.) but `npm ci` is appropriate anywhere the build should be
reproducible.

**Adding a new package:**
```bash
cd frontend
npm install <package>   # .npmrc ensures exact version is saved
# commit both package.json AND package-lock.json
```

**Checking for a compromised transitive dependency:**
```bash
cd frontend
npm ls <package-name>   # e.g. npm ls axios
```

