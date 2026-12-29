#!/usr/bin/env python3
"""Tests for pr_copy.py, against small repositories in a temporary folder: `github`
stands in for the remote, `checkout` for the main checkout.

Run with `make test-tooling` (part of `make check-fast`). Needs no network.
"""

import contextlib
import io
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

SCRIPTS = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
import pr_copy  # noqa: E402

CLEAN = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@localhost"]


def git(cwd, *args):
    return subprocess.run(["git", "-C", str(cwd), *IDENTITY, *args], check=True, env=CLEAN,
                          capture_output=True, text=True).stdout.strip()


class PrCopy(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = pathlib.Path(folder.name)
        self.github, self.checkout, self.temp = root / "github", root / "checkout", root / "tmp"
        self.temp.mkdir()
        self.github.mkdir()
        git(self.github, "init", "-q", "-b", "main")
        # check-fast fails when both files are there: neither PR alone does that.
        self.commit("main", {"base.txt": "one\n", "Makefile":
                             "check-fast:\n\t@! { test -f a.txt && test -f b.txt; }\n"})
        self.pull(1, {"a.txt": "a\n"})
        self.pull(2, {"b.txt": "b\n"})
        self.pull(3, {"base.txt": "three\n"})
        self.pull(4, {"base.txt": "four\n"})
        git(root, "clone", "-q", str(self.github), str(self.checkout))
        (self.checkout / "scripts").mkdir()
        (self.checkout / "frontend" / "node_modules" / "pkg").mkdir(parents=True)

    def commit(self, branch, files):
        for name, text in files.items():
            (self.github / name).write_text(text)
        git(self.github, "add", ".")
        git(self.github, "commit", "-q", "-m", branch)

    def pull(self, number, files):
        git(self.github, "checkout", "-q", "-b", f"pr{number}", "main")
        self.commit(f"pr{number}", files)
        git(self.github, "update-ref", f"refs/pull/{number}/head", "HEAD")
        git(self.github, "checkout", "-q", "main")

    def run_main(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(pr_copy, "__file__", str(self.checkout / "scripts" / "pr_copy.py")), \
                mock.patch.object(tempfile, "tempdir", str(self.temp)), \
                mock.patch.dict(os.environ, CLEAN, clear=True), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = pr_copy.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def copies(self):
        return list(self.temp.glob("pr-copy-*/uneasy"))

    def test_one_pr_on_the_latest_main(self):
        self.commit("main", {"later.txt": "after the clone\n"})
        code, out, _ = self.run_main("1")
        self.assertEqual(code, pr_copy.OK)
        copy = pathlib.Path(out.splitlines()[-1])
        self.assertTrue((copy / "a.txt").exists() and (copy / "later.txt").exists())
        self.assertEqual(git(copy, "rev-parse", "origin/main"), git(self.github, "rev-parse", "main"))
        self.assertEqual(git(copy, "diff", "--name-only", "origin/main"), "a.txt")

    def test_node_modules_is_a_copy_never_a_link(self):
        (self.checkout / "frontend" / "node_modules" / "pkg" / "x").write_text("kept")
        self.github.joinpath("frontend").mkdir()
        self.commit("main", {"frontend/package.json": "{}"})
        _, out, _ = self.run_main("1")
        modules = pathlib.Path(out.splitlines()[-1]) / "frontend" / "node_modules"
        self.assertFalse(modules.is_symlink())
        (modules / "pkg" / "x").unlink()
        self.assertTrue((self.checkout / "frontend" / "node_modules" / "pkg" / "x").exists())

    def test_a_part_copied_node_modules_is_removed(self):
        def half(command, **_):
            (pathlib.Path(command[-1]) / "node_modules" / "pkg").mkdir(parents=True)
            return subprocess.CompletedProcess(command, 1)
        copy = self.temp / "half"
        (copy / "frontend").mkdir(parents=True)
        with mock.patch.object(pr_copy.subprocess, "run", side_effect=half), \
                contextlib.redirect_stderr(io.StringIO()) as err:
            pr_copy.clone_modules(self.checkout, copy)
        self.assertFalse((copy / "frontend" / "node_modules").exists())
        self.assertIn("not copied whole", err.getvalue())

    def test_the_main_checkout_is_left_as_it_was(self):
        # Every session fetches in the main checkout. Runs that did so too read each
        # other's FETCH_HEAD, and a copy "of PR 1" held PR 2.
        def state():
            head = self.checkout / ".git" / "FETCH_HEAD"
            return git(self.checkout, "for-each-ref"), head.read_text() if head.exists() else None
        git(self.checkout, "fetch", "-q", "origin", "pull/3/head")
        before = state()
        self.commit("main", {"later.txt": "after the clone\n"})
        self.assertEqual(self.run_main("1", "2")[0], pr_copy.OK)
        self.assertEqual(state(), before)

    def test_copies_made_at_the_same_time_each_hold_their_own_pr(self):
        script = self.checkout / "scripts" / "pr_copy.py"
        script.write_text((SCRIPTS / "pr_copy.py").read_text())
        env = {**CLEAN, "TMPDIR": str(self.temp)}
        for _ in range(3):
            runs = [(n, subprocess.Popen([sys.executable, str(script), str(n)], env=env, text=True,
                                         stdout=subprocess.PIPE)) for n in (1, 2, 3)]
            for number, run in runs:
                out, _ = run.communicate(timeout=60)
                self.assertEqual(run.returncode, 0)
                want = git(self.github, "rev-parse", f"refs/pull/{number}/head")
                copy = out.splitlines()[-1]
                self.assertEqual(git(copy, "rev-parse", "HEAD^2"), want)

    def test_cannot_push_from_the_copy(self):
        _, out, _ = self.run_main("1")
        with self.assertRaises(subprocess.CalledProcessError):
            git(out.splitlines()[-1], "push", "origin", "HEAD:refs/heads/oops")

    def test_a_conflict_names_the_pr_and_the_file_and_leaves_no_copy(self):
        code, _, err = self.run_main("3", "4")
        self.assertEqual(code, pr_copy.NO_COPY)
        self.assertIn("#4", err)
        self.assertIn("base.txt", err)
        self.assertEqual(self.copies(), [])

    def test_a_pr_that_does_not_exist(self):
        self.assertEqual(self.run_main("99")[0], pr_copy.NO_COPY)
        self.assertEqual(self.copies(), [])

    def test_each_passes_alone_and_together_they_fail(self):
        with mock.patch.object(subprocess, "run", quiet(subprocess.run)):
            self.assertEqual(self.run_main("1", "--check")[0], pr_copy.OK)
            self.assertEqual(self.copies(), [], "a copy that passed is removed")
            self.assertEqual(self.run_main("1", "2", "--check")[0], pr_copy.CHECKS_FAILED)
            self.assertEqual(len(self.copies()), 1, "a copy that failed is kept")


def quiet(real):
    """subprocess.run with a child's output kept off the test's own."""
    def run(args, **kwargs):
        if not kwargs.get("capture_output"):
            kwargs.update(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return real(args, **kwargs)
    return run


if __name__ == "__main__":
    unittest.main()
