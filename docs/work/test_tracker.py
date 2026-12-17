#!/usr/bin/env python3
"""Tests for tracker.py: the coordinator hand-overs' name and title checks, the
later/ folder, and what `make tracker` prints.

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


class Tracker(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.work = pathlib.Path(self._dir.name)
        for folder in ("next", "later", "questions", "coord"):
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

    def test_later_items_are_counted_not_listed(self):
        self.write("later/a.md", "---\ntitle: A rare one\norder: 10\n---\n")
        self.write("later/b.md", "---\ntitle: Another\norder: 20\n---\n")
        code, out, _ = self.run_tracker()
        self.assertEqual(code, 0)
        self.assertIn("Later (rare faults, not queued): 2", out)
        self.assertIn("docs/work/later/", out)
        self.assertNotIn("A rare one", out)

    def test_a_malformed_later_file_fails(self):
        self.write("later/a.md", "---\ntitle: No order\n---\n")
        code, _, err = self.run_tracker("--check")
        self.assertEqual(code, 1)
        self.assertIn("later/a.md: missing 'order'", err)

    def test_an_item_may_come_after_a_later_one(self):
        self.write("next/a.md", "---\ntitle: A\norder: 10\nafter: later/b.md\n---\n")
        self.write("later/b.md", "---\ntitle: B\norder: 20\n---\n")
        self.assertEqual(self.run_tracker("--check")[0], 0)

    def test_no_handovers_says_none(self):
        _, out, _ = self.run_tracker()
        self.assertIn("Coordinator hand-overs waiting", out)
        self.assertIn("  none", out)


if __name__ == "__main__":
    unittest.main()
