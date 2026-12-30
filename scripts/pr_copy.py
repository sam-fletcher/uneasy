#!/usr/bin/env python3
"""A throwaway copy of one or more open PRs, merged onto the latest main.

    python3 scripts/pr_copy.py 654              (make pr-copy N=654)
    python3 scripts/pr_copy.py 600 601 --check  (make pr-combine N="600 601")

Prints the copy's path. It is a real clone in a new temporary folder, on a branch of
its own with `origin/main` set, so `make check-fast` and git work in it as they do in
a worktree, and a reviewer may run and break it. Its `node_modules` is a clone of the
main checkout's, never a link: `make` can run `npm ci`, which once emptied the main
checkout's folder through a link. `git push` to its origin is turned off. Delete the
folder when you have finished with it.

--check then runs `make -k check-fast` in it. Two PRs that each pass can fail
together, without a merge conflict: a link to a file the other one deleted, a
test one adds that the other breaks. The copy is removed when that passes, and
kept when it fails.

Exit status: 0 the copy is made (and passed); 1 the checks failed; 2 no copy was
made (a PR that can't be fetched, or a merge conflict, whose files are named).
"""

import argparse
import pathlib
import shutil
import subprocess
import sys
import tempfile

OK, CHECKS_FAILED, NO_COPY = 0, 1, 2


class NoCopy(Exception):
    """The message says why there is no copy."""


def git(cwd, *args):
    out = subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True)
    if out.returncode:
        raise NoCopy(f"git {args[0]}: {(out.stderr or out.stdout).strip()}")
    return out.stdout.strip()


def make_copy(checkout, copy):
    """An empty clone that borrows `checkout`'s objects but shares none of its refs: it
    fetches for itself from the same remote. Fetching in the main checkout raced every
    other session's fetch there for one FETCH_HEAD, and handed back the wrong PR."""
    remote = git(checkout, "remote", "get-url", "origin")
    git(checkout, "clone", "-q", "--shared", "--no-checkout", str(checkout), str(copy))
    git(copy, "remote", "set-url", "origin", remote)
    git(copy, "remote", "set-url", "--push", "origin", "no-pushing-from-a-pr-copy")
    git(copy, "config", "user.name", "pr-copy")
    git(copy, "config", "user.email", "pr-copy@localhost")


def combine(copy, numbers):
    """Fetch main and each PR into `copy`, and merge the PRs onto main in the order given.
    Returns main's commit and [(number, commit)]."""
    refs = [f"+refs/pull/{n}/head:refs/remotes/origin/pr/{n}" for n in numbers]
    git(copy, "fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main", *refs)
    main = git(copy, "rev-parse", "origin/main")
    git(copy, "checkout", "-q", "-B", "pr-copy", main)
    heads = [(n, git(copy, "rev-parse", f"origin/pr/{n}")) for n in numbers]
    for number, sha in heads:
        try:
            git(copy, "merge", "-q", "--no-ff", "-m", f"PR {number}", sha)
        except NoCopy as err:
            files = git(copy, "diff", "--name-only", "--diff-filter=U").splitlines()
            detail = ", ".join(files) if files else str(err)
            raise NoCopy(f"#{number} does not merge onto main plus the PRs before it: "
                         f"{detail}") from err
    return main, heads


def clone_modules(checkout, copy):
    """The main checkout's node_modules. On macOS `-c` copies on write, so it is quick and
    takes no room; Linux's cp has no such flag. Without a copy, `make` installs its own."""
    source = checkout / "frontend" / "node_modules"
    if not source.is_dir() or source.is_symlink():
        return
    flags = "-Rc" if sys.platform == "darwin" else "-R"
    if subprocess.run(["cp", flags, str(source), str(copy / "frontend")]).returncode:
        print("pr-copy: node_modules was not copied whole; make will install it", file=sys.stderr)
        shutil.rmtree(copy / "frontend" / "node_modules", ignore_errors=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="A throwaway copy of PRs merged onto main.")
    parser.add_argument("numbers", nargs="+", type=int, metavar="PR")
    parser.add_argument("--check", action="store_true", help="run make -k check-fast in it")
    args = parser.parse_args(argv)

    here = pathlib.Path(__file__).resolve().parent
    folder = pathlib.Path(tempfile.mkdtemp(prefix="pr-copy-"))
    copy = folder / "uneasy"
    try:
        checkout = pathlib.Path(git(here, "rev-parse", "--path-format=absolute",
                                    "--git-common-dir")).parent
        make_copy(checkout, copy)
        main_sha, heads = combine(copy, args.numbers)
    except NoCopy as err:
        shutil.rmtree(folder)
        print(f"pr-copy: {err}", file=sys.stderr)
        return NO_COPY
    clone_modules(checkout, copy)
    print(f"pr-copy: main {main_sha[:9]}"
          + "".join(f" + #{number} {sha[:9]}" for number, sha in heads))
    print(copy, flush=True)
    if not args.check:
        return OK
    if subprocess.run(["make", "-k", "check-fast"], cwd=copy).returncode:
        print(f"pr-copy: the checks FAILED on the combined code; it is kept in {copy}",
              file=sys.stderr)
        return CHECKS_FAILED
    shutil.rmtree(folder)
    print("pr-copy: the checks passed on the combined code; the copy is removed")
    return OK


if __name__ == "__main__":
    sys.exit(main())
