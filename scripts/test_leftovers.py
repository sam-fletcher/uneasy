#!/usr/bin/env python3
"""Tests for leftovers.py, on a throwaway repository with a fake `docker` on PATH,
so nothing touches the real worktrees or databases.

Run with `make test-tooling` (part of `make check-fast`).
"""

import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "leftovers.py")

# Answers the size query from $FAKE_DBS and records every other statement.
FAKE_DOCKER = """#!/bin/sh
for sql; do :; done
case "$sql" in
  SELECT*) cat "$FAKE_DBS" ;;
  *) echo "$sql" >>"$FAKE_DROPS" ;;
esac
"""

# name, open connections
DATABASES = [
    ("uneasy", 0), ("uneasy_test", 0), ("postgres", 0),
    ("uneasy_claude_gone", 0), ("uneasy_claude_gone_but_open", 1),
    ("uneasy_claude_unmerged", 0), ("uneasy_claude_unmerged_e2e", 0),
]


def git(cwd, *args):
    subprocess.run(["git", "-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com",
                    *args], check=True, capture_output=True, text=True)


@unittest.skipUnless(shutil.which("git") and shutil.which("lsof"), "needs git and lsof")
class Leftovers(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = os.path.realpath(tmp.name)
        origin = os.path.join(self.tmp, "origin.git")
        self.main = os.path.join(self.tmp, "main_checkout")
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", origin], check=True)
        subprocess.run(["git", "clone", "-q", origin, self.main], check=True, capture_output=True)
        git(self.main, "commit", "-q", "--allow-empty", "-m", "first")
        git(self.main, "push", "-q", "origin", "main")

        for name in ("merged", "unmerged", "dirty", "busy", "fresh"):
            path = self.tree(name)
            git(self.main, "worktree", "add", "-q", "-b", "claude/" + name, path)
            if name != "fresh":
                git(path, "commit", "-q", "--allow-empty", "-m", name)
            if name not in ("fresh", "unmerged"):
                git(self.main, "merge", "-q", "--no-ff", "-m", "merge " + name, "claude/" + name)
        git(self.main, "push", "-q", "origin", "main")
        with open(os.path.join(self.tree("dirty"), "notes.txt"), "w") as f:
            f.write("not yet committed\n")
        session = subprocess.Popen(["sleep", "60"], cwd=self.tree("busy"))
        self.addCleanup(session.wait)
        self.addCleanup(session.kill)

        self.bin = os.path.join(self.tmp, "bin")
        os.mkdir(self.bin)
        docker = os.path.join(self.bin, "docker")
        with open(docker, "w") as f:
            f.write(FAKE_DOCKER)
        os.chmod(docker, os.stat(docker).st_mode | stat.S_IEXEC)
        self.dbs = os.path.join(self.tmp, "dbs")
        with open(self.dbs, "w") as f:
            f.write("".join(f"{name}\t1000000\t{users}\n" for name, users in DATABASES))
        self.drops = os.path.join(self.tmp, "drops")

    def tree(self, name):
        return os.path.join(self.main, ".claude", "worktrees", name)

    def leftovers(self, *args):
        env = dict(os.environ, PATH=self.bin + os.pathsep + os.environ["PATH"],
                   FAKE_DBS=self.dbs, FAKE_DROPS=self.drops)
        proc = subprocess.run([sys.executable, SCRIPT, *args], cwd=self.main, env=env,
                              capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return proc.stdout

    def test_it_lists_what_is_finished_and_removes_nothing(self):
        out = self.leftovers()
        self.assertIn(".claude/worktrees/merged  claude/merged", out)
        for kept in ("unmerged  claude", "dirty", "busy", "fresh"):
            self.assertNotIn(".claude/worktrees/" + kept, out)
        self.assertIn("Databases no worktree's branch accounts for: 1,", out)
        self.assertIn("  uneasy_claude_gone  1 MB", out)
        self.assertIn("(kept, 1 open connection(s): uneasy_claude_gone_but_open)", out)
        self.assertTrue(os.path.isdir(self.tree("merged")))
        self.assertFalse(os.path.exists(self.drops))

    def test_remove_takes_only_what_was_listed(self):
        self.leftovers("--remove")
        self.assertFalse(os.path.exists(self.tree("merged")))
        for kept in ("unmerged", "dirty", "busy", "fresh"):
            self.assertTrue(os.path.isdir(self.tree(kept)), kept)
        with open(self.drops) as f:
            self.assertEqual(f.read(), 'DROP DATABASE "uneasy_claude_gone"\n')


if __name__ == "__main__":
    sys.exit(unittest.main())
