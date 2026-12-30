#!/usr/bin/env python3
"""Tests for tracker.py: the coordinator hand-overs' name and title checks, the
later/ and seen/ folders, and what `make tracker` prints.

Run with `make test-tooling` (part of `make check-fast`). Each case builds a
scratch docs/work/ and points the script at it.
"""

import contextlib
import datetime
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
        for folder in ("next", "later", "seen", "questions", "coord"):
            (self.work / folder).mkdir()
        self.look()

    def tearDown(self):
        self._dir.cleanup()

    def write(self, rel, text):
        (self.work / rel).write_text(text, encoding="utf-8")

    def look(self, days_ago=0, picked="nothing"):
        day = datetime.date.today() - datetime.timedelta(days=days_ago)
        self.write("health-look.md", f"---\nlooked: {day}\npicked: {picked}\n---\n")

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

    def seen(self, *lines, left="", folder="seen"):
        head = "---\ntitle: Two lines for one failure\norder: 10\n" + (f"left: {left}\n" if left else "")
        self.write(f"{folder}/a.md", head + "---\n\nWhy it happens.\n\n## Sightings\n\n"
                   + "\n".join(lines) + "\n")

    def test_a_cause_is_flagged_at_its_third_sighting(self):
        lines = ["- 2026-12-10 (#10, open): the war panel", "- 2026-12-11 (this PR, open): duels"]
        for folder in ("seen", "later"):
            with self.subTest(folder=folder):
                self.seen(*lines, folder=folder)
                code, out, _ = self.run_tracker()
                self.assertEqual(code, 0)
                self.assertIn("2x  Two lines for one failure", out)
                self.assertNotIn("look at the cause", out)
                self.seen(*lines, "- 2026-12-12 (#12, fixed): duels", folder=folder)
                self.assertIn("3x  Two lines for one failure  <- look at the cause", self.run_tracker()[1])
                self.assertEqual(self.run_tracker("--check")[0], 0)
                (self.work / folder / "a.md").unlink()

    def test_a_cause_the_owner_left_counts_only_newer_sightings(self):
        lines = [f"- 2026-12-{day} (#{day}, open): the war panel" for day in (10, 11, 12, 13)]
        self.seen(*lines, left="2026-12-11")
        self.assertNotIn("look at the cause", self.run_tracker()[1])
        self.seen(*lines, "- 2026-12-14 (#14, open): duels", left="2026-12-11")
        self.assertIn("look at the cause", self.run_tracker()[1])

    def test_anything_but_a_sighting_under_the_heading_fails(self):
        good = "- 2026-12-10 (#10, open): the war panel"
        rest = "2026-12-11 (#11, open): the duel"
        for line in ("- the duel too", "* " + rest, "+ " + rest, "1. " + rest, "  - " + rest, rest,
                     "-" + rest, "\u2022 " + rest, "**2026-12-11** (#11, open): the duel",
                     "and the duel, the day after", "- 2026-12-11 (#11, maybe): the duel",
                     "- 2026-13-45 (#11, open): the duel", "- 2999-01-01 (#11, open): the duel"):
            for folder in ("seen", "later", "next"):
                for lines in ((good, line), (line, good)):
                    with self.subTest(lines=lines, folder=folder):
                        self.seen(*lines, folder=folder)
                        code, _, err = self.run_tracker("--check")
                        self.assertEqual(code, 1)
                        self.assertIn("each line is one sighting", err)
                        (self.work / folder / "a.md").unlink()

    def test_a_sighting_outside_the_heading_fails(self):
        good = "- 2026-12-10 (#10, open): the war panel"
        for folder in ("seen", "later", "next"):
            for body in (f"{good}\n\n## Sightings\n\n{good}\n", f"### Sightings\n\n{good}\n",
                         "- 2026-12-11 (#11): the duel\n", "  * 2026-12-11: the duel\n",
                         "The duel too (this PR, open)\n"):
                with self.subTest(folder=folder, body=body):
                    self.write(f"{folder}/a.md", f"---\ntitle: A\norder: 10\n---\n\n{body}")
                    self.assertIn("a sighting goes under", self.run_tracker("--check")[2])
                    (self.work / folder / "a.md").unlink()

    def test_a_date_may_be_a_day_ahead_for_time_zones(self):
        today = datetime.date.today()
        for days, code in ((1, 0), (2, 1)):
            with self.subTest(days=days):
                self.seen(f"- {today + datetime.timedelta(days=days)} (#10, open): the war panel")
                self.assertEqual(self.run_tracker("--check")[0], code)

    def test_a_malformed_cause_fails(self):
        good = "- 2026-12-10 (#10, open): the war panel"
        for left in ("yesterday", "2026-99-99", "2999-01-01"):
            with self.subTest(left=left):
                self.seen(good, left=left)
                self.assertIn("'left' must be a past date", self.run_tracker("--check")[2])
        self.seen()
        self.assertIn("no sightings under", self.run_tracker("--check")[2])
        self.write("seen/a.md", f"---\ntitle: A\n---\n\n{good}\n")
        self.assertIn("no '## Sightings' heading", self.run_tracker("--check")[2])
        self.write("seen/a.md", good + "\n")
        self.assertIn("seen/a.md: no front matter", self.run_tracker("--check")[2])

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

    def test_the_last_health_look_is_marked_only_after_thirty_days(self):
        for days, due in ((0, False), (30, False), (31, True)):
            with self.subTest(days=days):
                self.look(days, picked="split the panel")
                _, out, _ = self.run_tracker()
                self.assertIn("(picked: split the panel)", out)
                self.assertEqual("run `make health`" in out, due)

    def test_a_malformed_health_look_fails(self):
        for text, problem in (
                ("", "no front matter"),
                ("looked: 2026-12-01\n", "no front matter"),
                ("---\npicked: nothing\n---\n", "'looked' must be a past date"),
                ("---\nlooked: last week\npicked: nothing\n---\n", "'looked' must be a past date"),
                ("---\nlooked: 2999-01-01\npicked: nothing\n---\n", "'looked' must be a past date"),
                ("---\nlooked: 2026-12-01\n---\n", "missing 'picked'"),
                ("---\nlooked: 2026-12-01\npicked:\n---\n", "missing 'picked'")):
            with self.subTest(text=text):
                self.write("health-look.md", text)
                code, _, err = self.run_tracker("--check")
                self.assertEqual(code, 1)
                self.assertIn(problem, err)
        (self.work / "health-look.md").unlink()
        self.assertIn("health-look.md: missing", self.run_tracker("--check")[2])


if __name__ == "__main__":
    unittest.main()
