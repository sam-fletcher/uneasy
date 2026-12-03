#!/usr/bin/env python3
"""Tests for check_test_database_url.py, run as the Makefile runs it.

Run with `make test-tooling` (part of `make check-fast`). Each case starts the
script in a child process with TEST_DATABASE_URL set in its environment, as
`make test-integration` does, and checks the exit status and the message. No
database is touched: the script only reads a string.
"""

import os
import pathlib
import subprocess
import sys
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "check_test_database_url.py"
HOST = "postgres://uneasy:s3cret-pw@localhost:5432"


def run_guard(url=None):
    """Run the guard with TEST_DATABASE_URL set to `url`, or unset when None."""
    env = {k: v for k, v in os.environ.items() if k != "TEST_DATABASE_URL"}
    if url is not None:
        env["TEST_DATABASE_URL"] = url
    return subprocess.run(
        [sys.executable, str(SCRIPT)], env=env, capture_output=True, text=True
    )


class GuardRefuses(unittest.TestCase):
    def assertRefused(self, url, reason):
        result = run_guard(url)
        self.assertEqual(result.returncode, 1, msg=result.stderr)
        self.assertIn(reason, result.stderr)
        # One line, and never the URL: it carries the password.
        self.assertEqual(result.stderr.count("\n"), 1, msg=result.stderr)
        self.assertNotIn("s3cret-pw", result.stderr)

    def test_empty(self):
        self.assertRefused("", "TEST_DATABASE_URL is empty")

    def test_whitespace_only(self):
        self.assertRefused("   ", "TEST_DATABASE_URL is empty")

    def test_unset(self):
        result = run_guard(None)
        self.assertEqual(result.returncode, 1, msg=result.stderr)
        self.assertIn("TEST_DATABASE_URL is empty", result.stderr)

    def test_no_database_name(self):
        self.assertRefused(HOST, "names no database")
        self.assertRefused(HOST + "/", "names no database")
        self.assertRefused(HOST + "/?sslmode=disable", "names no database")

    def test_dev_database(self):
        self.assertRefused(HOST + "/uneasy?sslmode=disable", "dev database 'uneasy'")
        self.assertRefused(HOST + "/uneasy", "dev database 'uneasy'")
        self.assertRefused(HOST + "/UNEASY", "dev database 'uneasy'")
        self.assertRefused(HOST + "/%75neasy", "dev database 'uneasy'")

    def test_dev_database_named_by_query_param(self):
        self.assertRefused(HOST + "/?dbname=uneasy", "dev database 'uneasy'")
        self.assertRefused(HOST + "/uneasy_test?dbname=uneasy", "dev database 'uneasy'")

    def test_keyword_form(self):
        self.assertRefused("host=localhost user=uneasy", "names no database")
        self.assertRefused("host=localhost dbname=uneasy", "dev database 'uneasy'")


class GuardAccepts(unittest.TestCase):
    def assertAccepted(self, url):
        result = run_guard(url)
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        self.assertEqual(result.stderr, "")

    def test_test_database(self):
        self.assertAccepted(HOST + "/uneasy_test?sslmode=disable")

    def test_private_worktree_database(self):
        self.assertAccepted(HOST + "/uneasy_claude_b5ae01?sslmode=disable")
        self.assertAccepted(HOST + "/uneasy_anything_else?sslmode=disable")

    def test_database_named_by_query_param(self):
        self.assertAccepted(HOST + "/?dbname=uneasy_test")

    def test_keyword_form(self):
        self.assertAccepted("host=localhost dbname=uneasy_test")


if __name__ == "__main__":
    unittest.main()
