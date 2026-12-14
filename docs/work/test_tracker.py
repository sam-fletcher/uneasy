#!/usr/bin/env python3
"""Tests for tracker.py's coordinator hand-overs: the name and title checks, and
the list `make tracker` prints.

Run with `make test-tooling` (part of `make check-fast`). Each case builds a
scratch docs/work/ and points the script at it.
"""

import contextlib
import io
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tracker  # noqa: E402

HANDOVER = "---\ntitle: \"Notifications: the push redesign\"\n---\n\n# Hand-over\n"


class CoordHandovers(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.work = pathlib.Path(self._dir.name)
        for folder in ("next", "questions", "coord"):
            (self.work / folder).mkdir()

    def tearDown(self):
        self._dir.cleanup()

    def write(self, rel, text):
        (self.work / rel).write_text(text, encoding="utf-8")

    def run_tracker(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(tracker, "WORK", self.work), \
                mock.patch.object(sys, "argv", ["tracker.py", *args]), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = tracker.main()
        return code, out.getvalue(), err.getvalue()

    def test_a_dated_topic_with_a_title_passes_and_is_listed(self):
        self.write("coord/2026-12-14-notifications.md", HANDOVER)
        self.assertEqual(self.run_tracker("--check")[0], 0)
        _, out, _ = self.run_tracker()
        self.assertIn("Notifications: the push redesign", out)
        self.assertIn("coord/2026-12-14-notifications.md", out)

    def test_a_name_with_no_topic_fails(self):
        self.write("coord/2026-12-14.md", HANDOVER)
        code, _, err = self.run_tracker("--check")
        self.assertEqual(code, 1)
        self.assertIn("coord/2026-12-14.md is not a coordinator hand-over", err)

    def test_a_note_moved_in_by_git_fails(self):
        self.write("coord/claude-fervent-lederberg.md", HANDOVER)
        self.assertEqual(self.run_tracker("--check")[0], 1)

    def test_a_handover_with_no_title_fails(self):
        self.write("coord/2026-12-14-deps.md", "# Hand-over\n")
        code, _, err = self.run_tracker("--check")
        self.assertEqual(code, 1)
        self.assertIn("coord/2026-12-14-deps.md: missing 'title'", err)

    def test_no_handovers_says_none(self):
        _, out, _ = self.run_tracker()
        self.assertIn("Coordinator hand-overs waiting", out)
        self.assertIn("  none", out)


if __name__ == "__main__":
    unittest.main()
