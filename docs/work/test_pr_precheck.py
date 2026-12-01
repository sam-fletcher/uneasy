#!/usr/bin/env python3
"""Tests for pr_precheck.py: the pure parts, and the exit status on fixtures.

Run with `make test-tooling` (part of `make check-fast`). No GitHub and no
network: the CLI cases read a saved PR from a temporary file.
"""

import contextlib
import io
import json
import os
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pr_precheck as pc  # noqa: E402

# Built from parts, as in pr_precheck.py, so this file is not itself a hit.
PERSONAL = "/" + "Users/someone/notes.md"


def diff_for(path, *lines, new=False):
    """A minimal `gh pr diff` section for one file."""
    head = [f"diff --git a/{path} b/{path}"]
    if new:
        head.append("new file mode 100644")
    head += ["index 0000000..1111111 100644", f"--- a/{path}", f"+++ b/{path}"]
    return "\n".join(head + list(lines)) + "\n"


def pr(**overrides):
    """A saved PR with nothing wrong in it, for the CLI and render cases."""
    data = {
        "number": 999, "title": "Fixture", "state": "OPEN",
        "head": "claude/fixture", "head_oid": "a" * 40, "base": "main",
        "body": "## Why\n\nA plain body.\n", "commits": [],
        "diff": "", "checks": [{"name": "check", "bucket": "pass", "link": ""}],
        "behind": 0, "errors": {}, "specs": {},
    }
    data.update(overrides)
    return data


class DiffParsing(unittest.TestCase):
    def test_statuses_for_added_deleted_renamed_and_edited(self):
        diff = "\n".join([
            "diff --git a/docs/work/next/a.md b/docs/work/next/a.md",
            "deleted file mode 100644",
            "diff --git a/docs/work/notes/b.md b/docs/work/notes/b.md",
            "new file mode 100644",
            "diff --git a/docs/work/old.md b/docs/work/new.md",
            "similarity index 90%",
            "rename from docs/work/old.md",
            "rename to docs/work/new.md",
            "diff --git a/docs/work/questions/c.md b/docs/work/questions/c.md",
            "index 1..2 100644",
        ])
        self.assertEqual(pc.diff_files(diff), [
            ("D", "docs/work/next/a.md"),
            ("A", "docs/work/notes/b.md"),
            ("R", "docs/work/new.md"),
            ("M", "docs/work/questions/c.md"),
        ])

    def test_added_lines_number_across_hunks_and_skip_removed_lines(self):
        diff = diff_for("frontend/src/x.ts",
                        "@@ -1,3 +1,4 @@",
                        " keep one",
                        "-gone",
                        "+new two",
                        " keep three",
                        "+new four",
                        "@@ -20,2 +21,3 @@",
                        " context",
                        "+++ looks like a header but is added",
                        "+last")
        self.assertEqual(pc.added_lines(diff), [
            ("frontend/src/x.ts", 2, "new two"),
            ("frontend/src/x.ts", 4, "new four"),
            ("frontend/src/x.ts", 22, "++ looks like a header but is added"),
            ("frontend/src/x.ts", 23, "last"),
        ])


class TrackerFiles(unittest.TestCase):
    def test_edit_or_delete_of_an_entry_is_flagged_and_an_added_one_is_not(self):
        lines, flagged = pc.tracker_entries([
            ("A", "docs/work/notes/mine.md"),
            ("D", "docs/work/next/done-item.md"),
            ("M", "docs/work/questions/someone-elses.md"),
            ("M", "docs/work/README.md"),
            ("A", "docs/work/next/new-item.md"),
            ("M", "frontend/src/x.ts"),
        ])
        self.assertEqual(flagged, 2)
        text = "\n".join(lines)
        self.assertIn("added   docs/work/notes/mine.md", text)
        self.assertIn("deleted docs/work/next/done-item.md  FLAG", text)
        self.assertIn("edited  docs/work/questions/someone-elses.md  FLAG", text)
        self.assertIn("M  docs/work/README.md", text)
        self.assertNotIn("frontend/src", text)

    def test_no_docs_work_files(self):
        lines, flagged = pc.tracker_entries([("M", "frontend/src/x.ts")])
        self.assertEqual((lines, flagged), (["  no files under docs/work/"], 0))


class E2eMapping(unittest.TestCase):
    def test_labels_are_stems_or_the_route_url_segment(self):
        self.assertEqual(pc.name_pattern("frontend/src/lib/components/FairTrade.svelte")[0],
                         "FairTrade")
        self.assertEqual(pc.name_pattern("frontend/src/lib/slotText.ts")[0], "slotText")
        self.assertEqual(pc.name_pattern("frontend/src/routes/table/[id]/+page.svelte")[0],
                         "/table/")
        self.assertEqual(pc.name_pattern("frontend/src/routes/[id]/+layout.ts")[0], "/routes/")

    def test_route_pattern_matches_the_url_not_the_word(self):
        _, pattern = pc.name_pattern("frontend/src/routes/table/[id]/+page.svelte")
        self.assertTrue(pattern.search("await page.goto(`/table/${tableId}`)"))
        self.assertFalse(pattern.search("the table shell"))

    def test_targets_skip_deleted_unit_tests_and_other_folders(self):
        targets, skipped = pc.e2e_targets([
            ("M", "frontend/src/lib/a/Panel.svelte"),
            ("D", "frontend/src/lib/a/Gone.svelte"),
            ("A", "frontend/src/lib/a/Panel.test.ts"),
            ("M", "frontend/src/lib/b.ts"),
            ("M", "handler/plans.go"),
            ("M", "frontend/tests/e2e/chat.spec.ts"),
        ])
        self.assertEqual([(p, label) for p, label, _ in targets], [
            ("frontend/src/lib/a/Panel.svelte", "Panel"),
            ("frontend/src/lib/b.ts", "b"),
        ])
        self.assertEqual(skipped, 1)

    def test_a_name_matches_only_as_a_whole_word(self):
        specs = {
            "frontend/tests/e2e/a.spec.ts": "await page.getByText('RetinueViewer')",
            "frontend/tests/e2e/b.spec.ts": "open the RetinueView panel",
            "frontend/tests/e2e/c.spec.ts": "table_shell",
        }
        pattern = pc.name_pattern("frontend/src/lib/RetinueView.svelte")[1]
        self.assertEqual(pc.specs_mentioning(pattern, specs),
                         ["frontend/tests/e2e/b.spec.ts"])


class CiAndPublicRepo(unittest.TestCase):
    def test_pending_is_not_a_failure_and_fail_wins(self):
        self.assertEqual(pc.ci_state([{"bucket": "pass"}, {"bucket": "pending"}]), "pending")
        self.assertEqual(pc.ci_state([{"bucket": "pending"}, {"bucket": "fail"}]), "fail")
        self.assertEqual(pc.ci_state([{"bucket": "pass"}, {"bucket": "skipping"}]), "pass")

    def test_personal_path_hits_added_lines_only(self):
        data = pr(diff=diff_for("docs/x.md", "@@ -1 +1,2 @@", "-" + PERSONAL, "+" + PERSONAL,
                                "+cites _RULES"))
        hits = pc.public_hits(data)
        self.assertEqual([(t, w) for t, w, _ in hits], [
            ("personal path", "docs/x.md:1"),
            ("_RULES", "docs/x.md:2"),
        ])

    def test_personal_path_in_body_and_commit_messages(self):
        data = pr(body="line\n" + PERSONAL,
                  commits=[{"oid": "abcdef123456", "headline": "h",
                            "body": "x\n" + PERSONAL}])
        where = [w for t, w, _ in pc.public_hits(data) if t == "personal path"]
        # The headline is line 1 of a commit message.
        self.assertEqual(where, ["PR body:2", "commit abcdef1:3"])

    def test_adr_needs_a_word_boundary(self):
        data = pr(body="see adr/DECISIONS.md\npadr/ no")
        self.assertEqual([w for t, w, _ in pc.public_hits(data) if t == "adr/"],
                         ["PR body:1"])


class Cli(unittest.TestCase):
    """The exit status, run through the same fixture path as the dry run."""

    def run_fixture(self, data):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "saved.json"
            path.write_text(json.dumps(data), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = pc.main([str(data["number"]), "--fixture", str(path)])
        return code, out.getvalue()

    def test_personal_path_in_the_body_exits_one(self):
        code, text = self.run_fixture(pr(body="oops " + PERSONAL))
        self.assertEqual(code, 1)
        self.assertIn("[personal path] PR body:1", text)
        self.assertIn("FAIL", text)

    def test_pending_ci_and_public_terms_exit_zero(self):
        code, text = self.run_fixture(pr(
            checks=[{"name": "check", "bucket": "pending", "link": "https://x"}],
            body="mentions _RULES and adr/ only"))
        self.assertEqual(code, 0)
        self.assertIn("pending: 0 of 1 passed; checks still running", text)
        self.assertIn("[_RULES] PR body:1", text)

    def test_unlisted_e2e_component_is_called_out(self):
        code, text = self.run_fixture(pr(
            diff=diff_for("frontend/src/lib/Solo.svelte", "@@ -0,0 +1 @@", "+<p/>", new=True),
            specs={"frontend/tests/e2e/x.spec.ts": "nothing relevant"}))
        self.assertEqual(code, 0)
        self.assertIn("NONE: 1 file(s) no spec names", text)
        self.assertIn("    frontend/src/lib/Solo.svelte", text)

    def test_missing_number_is_a_usage_error(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit):
            pc.main([])
        self.assertIn("usage", err.getvalue())


if __name__ == "__main__":
    unittest.main()
