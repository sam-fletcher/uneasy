#!/usr/bin/env python3
"""Tests for check_docs.py: each rule fails on a violation in a scratch tree,
and the real docs/ tree passes.

Run with `make test-tooling` (part of `make check-fast`).
"""

import os
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_docs as cd  # noqa: E402

INDEXES = {"docs/rules": "docs/rules/README.md"}


class ScratchTree(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._dir.name)
        self.write("docs/rules/README.md",
                   "# Rules\n\n- Dice → [Dice rolls](dice.md)\n")
        self.write("docs/rules/dice.md", "# Dice rolls\n\n## The vote\n\nText.\n")

    def tearDown(self):
        self._dir.cleanup()

    def write(self, rel, text):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def problems(self, max_bytes=cd.MAX_BYTES):
        return cd.check(self.root, INDEXES, max_bytes)

    def test_a_complete_tree_passes(self):
        self.assertEqual(self.problems(), [])

    def test_a_file_missing_from_its_index_fails(self):
        self.write("docs/rules/shake-up.md", "# Shake-Up\n")
        [p] = self.problems()
        self.assertIn("docs/rules/shake-up.md has no line in docs/rules/README.md", p)

    def test_a_dead_link_fails(self):
        self.write("docs/rules/dice.md", "# Dice\n\nSee [the vote](vote.md).\n")
        [p] = self.problems()
        self.assertIn("docs/rules/dice.md:3: links to vote.md, which doesn't exist", p)

    def test_a_dead_anchor_fails_and_a_live_one_passes(self):
        self.write("docs/rules/other.md",
                   "# Other\n\n[ok](dice.md#the-vote) [bad](dice.md#the-roll)\n")
        self.write("docs/rules/README.md",
                   "- [Dice](dice.md)\n- [Other](other.md)\n")
        [p] = self.problems()
        self.assertIn("links to dice.md#the-roll", p)

    def test_an_anchor_in_the_same_file(self):
        self.write("docs/rules/dice.md", "# Dice\n\n## A & B\n\n[up](#a--b) [no](#c)\n")
        [p] = self.problems()
        self.assertIn("links to #c", p)

    def test_an_oversized_file_fails(self):
        self.write("docs/rules/dice.md", "# Dice\n\n" + "x" * 300 + "\n")
        [p] = self.problems(max_bytes=200)
        self.assertIn("docs/rules/dice.md is 309 bytes, over the 200-byte limit", p)

    def test_links_in_code_are_not_links(self):
        self.write("docs/rules/dice.md",
                   "# Dice\n\n`[a](gone.md)`\n\n```\n[b](gone.md)\n```\n")
        self.assertEqual(self.problems(), [])

    def test_external_links_are_not_followed(self):
        self.write("docs/rules/dice.md", "# Dice\n\n[x](https://example.com/gone.md)\n")
        self.assertEqual(self.problems(), [])

    def test_a_missing_index_fails(self):
        (self.root / "docs/rules/README.md").unlink()
        [p] = self.problems()
        self.assertIn("docs/rules/README.md, the index of docs/rules, doesn't exist", p)


class Slugs(unittest.TestCase):
    def test_githubs_rules(self):
        self.assertEqual(cd.slug("Health check & database backups"),
                         "health-check--database-backups")
        self.assertEqual(cd.slug("Driving a plan (`cmd/plandriver`)"),
                         "driving-a-plan-cmdplandriver")
        self.assertEqual(cd.slug("Layout & interaction"), "layout--interaction")
        self.assertEqual(cd.slug("make check_fast"), "make-check_fast")
        self.assertEqual(cd.slug("The `snake_case` name"), "the-snake_case-name")


class TheRealTree(unittest.TestCase):
    def test_docs_pass(self):
        self.assertEqual(cd.check(), [])


if __name__ == "__main__":
    unittest.main()
