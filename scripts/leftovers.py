#!/usr/bin/env python3
"""What finished sessions left behind on this machine: `make leftovers`.

Lists, and removes only when given --remove (`make leftovers REMOVE=1`):

  - worktrees under the main checkout's .claude/worktrees/ whose branch has had
    commits, has all of them in origin/main, and has nothing uncommitted or
    untracked. A locked one, or one that any process is working in, is kept.
    So is one holding an ignored file that isn't build output, a cache or the
    local settings (KNOWN_IGNORED), since removing it would delete the file.
  - local `uneasy_*` databases named after a branch that is all in origin/main.
    One that a worktree or an unmerged branch (local or on origin) accounts for
    is kept; so is one with an open connection, and `uneasy` and `uneasy_test`
    are never looked at. A name matching no branch is listed apart and never
    removed: whose it is is unknown.

Removal is `git worktree remove` without --force and `DROP DATABASE` without
FORCE, so git and Postgres refuse whatever changed since the list was made.
Branches are left alone. A removed worktree's databases show up on the next run.
"""

import argparse
import pathlib
import re
import subprocess
import sys

DB_CONTAINER = "uneasy-db-1"
PROTECTED = ("uneasy", "uneasy_test")
DB_NAME = re.compile(r"uneasy_[a-z0-9_]+")
NAME_LIMIT = 63  # Postgres cuts a longer database name off here.

# Ignored files a finished worktree may lose without a word; a name ending in /
# covers everything under it. CACHE_NAMES count wherever they are.
KNOWN_IGNORED = (".claude/settings.local.json", "server", ".air_tmp/", ".air_tmp_e2e/",
                 ".ruff_cache/", "cmd/server/frontend_dist/", "node_modules/",
                 "frontend/node_modules/", "frontend/.svelte-kit/", "frontend/build/",
                 "frontend/test-results/", "frontend/playwright-report/",
                 "frontend/playwright/.cache/")
CACHE_NAMES = ("__pycache__", ".DS_Store")


def run(*args, check=True):
    proc = subprocess.run(args, capture_output=True, text=True)
    if check and proc.returncode:
        sys.exit(f"leftovers: {' '.join(args[:4])} failed: {proc.stderr.strip()}")
    return proc


def git(path, *args):
    return run("git", "-C", str(path), *args).stdout.strip()


def worktrees(main):
    """[{path, branch, locked}] for every worktree git knows that still exists."""
    found = []
    for block in git(main, "worktree", "list", "--porcelain").split("\n\n"):
        fields = dict(line.partition(" ")[::2] for line in block.splitlines())
        path = pathlib.Path(fields["worktree"])
        if path.is_dir():
            found.append({"path": path, "locked": "locked" in fields,
                          "branch": fields.get("branch", "").removeprefix("refs/heads/")})
    return found


def busy_dirs():
    """The working directory of every process lsof can see, or None if it sees none."""
    try:
        out = run("lsof", "-d", "cwd", "-Fn", check=False).stdout
    except OSError:
        return None
    dirs = {line[1:] for line in out.splitlines() if line.startswith("n/")}
    return dirs or None


def finished(main, branch, mainline):
    """True when the branch did work and all of it is in origin/main. A branch with
    no commits of its own (a session just started) is also "in" main, so it has
    to show work: a tip off main's own line, or a commit in its reflog."""
    if run("git", "-C", str(main), "merge-base", "--is-ancestor", f"refs/heads/{branch}",
           "origin/main", check=False).returncode:
        return False
    if git(main, "rev-parse", f"refs/heads/{branch}") not in mainline:
        return True
    reflog = git(main, "log", "-g", "--format=%gs", f"refs/heads/{branch}")
    return any(line.startswith("commit") for line in reflog.splitlines())


def known_ignored(path):
    return (any(path == k or (k.endswith("/") and path.startswith(k)) for k in KNOWN_IGNORED)
            or pathlib.PurePosixPath(path).name in CACHE_NAMES)


def removable_worktrees(main, trees, busy):
    """(worktrees to remove, [(worktree, the ignored file it is kept for)])."""
    home = main / ".claude" / "worktrees"
    mainline = set(git(main, "rev-list", "--first-parent", "origin/main").split())
    found, held = [], []
    for tree in trees:
        path = str(tree["path"].resolve())
        if (tree["path"].parent.resolve() != home.resolve() or tree["locked"] or not tree["branch"]
                or any(d == path or d.startswith(path + "/") for d in busy)
                or not finished(main, tree["branch"], mainline)):
            continue
        status = git(path, "status", "--porcelain", "--ignored=matching",
                     "--untracked-files=all").splitlines()
        if any(not line.startswith("!! ") for line in status):
            continue
        unknown = [line[3:] for line in status if not known_ignored(line[3:])]
        if unknown:
            held.append((tree, unknown[0]))
        else:
            found.append(tree)
    return found, held


def psql(sql):
    return run("docker", "exec", DB_CONTAINER, "psql", "-U", "uneasy", "-d", "postgres",
               "-At", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-c", sql, check=False)


def databases():
    """[(name, bytes, open connections)] for the `uneasy_*` databases, or None."""
    try:
        proc = psql("SELECT datname, pg_database_size(datname), (SELECT count(*) FROM "
                    "pg_stat_activity a WHERE a.datname = d.datname) FROM pg_database d ORDER BY 1")
    except OSError:
        return None
    if proc.returncode:
        return None
    rows = [line.split("\t") for line in proc.stdout.splitlines()]
    return [(name, int(size), int(users)) for name, size, users in rows
            if DB_NAME.fullmatch(name) and name not in PROTECTED]


def named_for(name, branches):
    """A session names its database after its branch (the test-worktree skill),
    sometimes with a suffix (`_e2e`)."""
    for branch in branches:
        own = "uneasy_" + re.sub(r"[^a-z0-9]", "_", branch)
        if name == own[:NAME_LIMIT] or name.startswith(own + "_"):
            return True
    return False


def branches(main, merged):
    """The local and origin branches that are all in origin/main (`--merged`), or
    that are not (`--no-merged`)."""
    refs = git(main, "for-each-ref", merged, "origin/main", "--format=%(refname)",
               "refs/heads", "refs/remotes/origin")
    names = {r.removeprefix("refs/heads/").removeprefix("refs/remotes/origin/")
             for r in refs.split()}
    return names - {"main", "HEAD"}


def sort_databases(main, trees, found):
    """(a finished branch's, whose is unknown) among `found`. Anything still
    claimed is in neither. A worktree claims its branch and its folder's name,
    the branch a session starts on and may have made a database under."""
    claimed = branches(main, "--no-merged") | {"main"}
    for tree in trees:
        claimed |= {b for b in (tree["branch"], "claude/" + tree["path"].name) if b}
    done = branches(main, "--merged")
    free = [d for d in found if not named_for(d[0], claimed)]
    return ([d for d in free if named_for(d[0], done)],
            [d for d in free if not named_for(d[0], done)])


def megabytes(size):
    return f"{size / 1e6:,.0f} MB"


def main(argv=None):
    parser = argparse.ArgumentParser(description="List what finished sessions left behind.")
    parser.add_argument("--remove", action="store_true", help="remove what is listed")
    args = parser.parse_args(argv)

    common = run("git", "rev-parse", "--path-format=absolute", "--git-common-dir").stdout.strip()
    home = pathlib.Path(common).parent
    trees = worktrees(home)
    busy = busy_dirs()
    if busy is None:
        sys.exit("leftovers: lsof shows no working directories, so a worktree in use "
                 "cannot be told from an idle one. Nothing listed or removed.")

    removable, held = removable_worktrees(home, trees, busy)
    stale = [(t, int(run("du", "-sk", str(t["path"]), check=False).stdout.split()[0]) * 1024)
             for t in removable]
    print(f"Worktrees merged into origin/main, clean and not in use: {len(stale)}, "
          f"{megabytes(sum(size for _, size in stale))}")
    for tree, size in stale:
        print(f"  .claude/worktrees/{tree['path'].name}  {tree['branch']}  {megabytes(size)}")
    for tree, ignored in held:
        print(f"  (kept .claude/worktrees/{tree['path'].name}: ignored file {ignored})")

    found = databases()
    orphans = []
    if found is None:
        print(f"Databases: not read (is the {DB_CONTAINER} container running?)")
    else:
        done, unknown = sort_databases(home, trees, found)
        orphans = [d for d in done if not d[2]]
        print(f"Databases of finished branches: {len(orphans)}, "
              f"{megabytes(sum(d[1] for d in orphans))}")
        for name, size, _ in orphans:
            print(f"  {name}  {megabytes(size)}")
        for name, _, users in done:
            if users:
                print(f"  (kept, {users} open connection(s): {name})")
        print(f"Databases not removed, whose is unknown: {len(unknown)}, "
              f"{megabytes(sum(d[1] for d in unknown))}")
        for name, size, _ in unknown:
            print(f"  {name}  {megabytes(size)}")

    if not args.remove:
        print("Nothing removed. To remove what is listed: make leftovers REMOVE=1")
        return 0
    failures = 0
    for tree, _ in stale:
        proc = run("git", "-C", str(home), "worktree", "remove", str(tree["path"]), check=False)
        failures += bool(proc.returncode)
        print(f"removed .claude/worktrees/{tree['path'].name}" if not proc.returncode
              else f"kept .claude/worktrees/{tree['path'].name}: git refused to remove it")
    for name, _, _ in orphans:
        proc = psql(f'DROP DATABASE "{name}"')
        failures += bool(proc.returncode)
        print(f"dropped {name}" if not proc.returncode
              else f"kept {name}: {proc.stderr.strip()}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
