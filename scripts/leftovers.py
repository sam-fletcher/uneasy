#!/usr/bin/env python3
"""What finished sessions left behind on this machine: `make leftovers`.

Lists, and removes only when given --remove (`make leftovers REMOVE=1`):

  - worktrees under the main checkout's .claude/worktrees/ whose branch has had
    commits, has all of them in origin/main, and has nothing uncommitted or
    untracked. A locked one, or one that any process is working in, is kept.
  - local `uneasy_*` databases that no existing worktree's branch accounts for.
    One with an open connection is kept; `uneasy` and `uneasy_test` are never
    looked at.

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


def removable_worktrees(main, trees, busy):
    home = main / ".claude" / "worktrees"
    mainline = set(git(main, "rev-list", "--first-parent", "origin/main").split())
    found = []
    for tree in trees:
        path = str(tree["path"].resolve())
        if (tree["path"].parent.resolve() != home.resolve() or tree["locked"] or not tree["branch"]
                or any(d == path or d.startswith(path + "/") for d in busy)
                or not finished(main, tree["branch"], mainline)
                or git(path, "status", "--porcelain", "--untracked-files=all")):
            continue
        found.append(tree)
    return found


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


def accounted(name, trees):
    """A session names its database after its branch (the test-worktree skill),
    sometimes with a suffix (`_e2e`). The folder's name counts too: it is the
    branch a session starts on and may have made a database under."""
    for tree in trees:
        for branch in (tree["branch"], "claude/" + tree["path"].name):
            own = "uneasy_" + re.sub(r"[^a-z0-9]", "_", branch)
            if branch and (name == own[:NAME_LIMIT] or name.startswith(own + "_")):
                return True
    return False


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

    stale = [(t, int(run("du", "-sk", str(t["path"]), check=False).stdout.split()[0]) * 1024)
             for t in removable_worktrees(home, trees, busy)]
    print(f"Worktrees merged into origin/main, clean and not in use: {len(stale)}, "
          f"{megabytes(sum(size for _, size in stale))}")
    for tree, size in stale:
        print(f"  .claude/worktrees/{tree['path'].name}  {tree['branch']}  {megabytes(size)}")

    found = databases()
    orphans = []
    if found is None:
        print(f"Databases: not read (is the {DB_CONTAINER} container running?)")
    else:
        unclaimed = [d for d in found if not accounted(d[0], trees)]
        orphans = [d for d in unclaimed if not d[2]]
        print(f"Databases no worktree's branch accounts for: {len(orphans)}, "
              f"{megabytes(sum(d[1] for d in orphans))}")
        for name, size, _ in orphans:
            print(f"  {name}  {megabytes(size)}")
        for name, _, users in unclaimed:
            if users:
                print(f"  (kept, {users} open connection(s): {name})")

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
