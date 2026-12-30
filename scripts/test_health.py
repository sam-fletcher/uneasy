#!/usr/bin/env python3
"""Tests for health.py (`make health`), one per rule of each section of the report.

Run with `make test-tooling`. The git cases build a scratch repository with dated
commits. The ESLint case runs the real thing on a scratch frontend that borrows
this checkout's node_modules, which `make test-tooling` installs.
"""

import datetime
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import health  # noqa: E402

REPO = pathlib.Path(__file__).resolve().parent.parent
NOW = datetime.datetime(2026, 6, 30, 12, tzinfo=datetime.timezone.utc)
SINCE = int((NOW - datetime.timedelta(days=health.DAYS)).timestamp())


def text(lines, tag="x"):
    return "".join(f"{tag} := {n}\n" for n in range(lines))


class Repo(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._dir.name) / "repo"
        self.root.mkdir()
        self.git("init", "-q", "-b", "main")

    def tearDown(self):
        self._dir.cleanup()

    def git(self, *args, days_ago=0, root=None):
        date = f"@{int((NOW - datetime.timedelta(days=days_ago)).timestamp())} +0000"
        env = {**os.environ, "GIT_AUTHOR_DATE": date, "GIT_COMMITTER_DATE": date,
               "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
               "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid",
               "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
        subprocess.run(["git", "-C", str(root or self.root), *args], check=True,
                       capture_output=True, env=env)

    def write(self, path, content):
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(content, encoding="utf-8")

    def commit(self, days_ago, files):
        for path, content in files.items():
            self.write(path, content)
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "c", days_ago=days_ago)

    def pr(self, number, days_ago, *commits):
        """A branch with one commit per dict in `commits`, merged as GitHub merges it."""
        self.git("switch", "-q", "-c", f"pr{number}")
        for files in commits:
            self.commit(days_ago, files)
        self.git("switch", "-q", "main")
        self.git("merge", "-q", "--no-ff", f"pr{number}",
                 "-m", f"Merge pull request #{number} from o/pr{number}", days_ago=days_ago)

    def growth(self):
        rows, has_history = health.growth(self.root, health.product_files(self.root), SINCE)
        return {path: (now, before, prs) for path, now, before, prs in rows}, has_history, rows


class Growing(Repo):
    def test_lines_then_and_prs_once_each_within_the_window(self):
        self.commit(90, {"a.go": text(10)})
        self.pr(1, 60, {"a.go": text(20)})  # Too old to count.
        self.pr(2, 10, {"a.go": text(25)}, {"a.go": text(30)})  # Two commits, one PR.
        self.pr(3, 5, {"a.go": text(40)})
        rows, has_history, _ = self.growth()
        self.assertTrue(has_history)
        self.assertEqual(rows["a.go"], (40, 20, 2))

    def test_a_big_file_that_many_prs_touch_comes_first(self):
        self.commit(90, {"huge.go": text(500), "busy.go": text(100), "z_both.go": text(300)})
        for number in range(1, 5):
            self.pr(number, 4, {"busy.go": text(100 + number), "z_both.go": text(300 + number)})
        _, _, rows = self.growth()
        self.assertEqual([r[0] for r in rows], ["z_both.go", "busy.go", "huge.go"])

    def test_a_moved_file_keeps_its_old_size_and_prs_and_a_new_one_says_new(self):
        old, new = "frontend/src/routes/t (a)/[id]/page one.ts", "frontend/src/lib/[x] two.ts"
        self.commit(90, {old: text(50)})
        self.pr(1, 20, {old: text(60)})
        (self.root / new).parent.mkdir(parents=True)
        self.git("mv", old, new)
        self.pr(2, 10, {new: text(62), "fresh.go": text(7)})
        rows, _, _ = self.growth()
        self.assertEqual(rows[new], (62, 50, 2))
        self.assertEqual(rows["fresh.go"], (7, None, 1))

    def test_thirty_days_ago_is_read_from_the_main_line_not_a_side_branch(self):
        self.commit(90, {"a.go": text(10)})
        self.git("switch", "-q", "-c", "side")
        self.commit(40, {"a.go": text(20)})  # Older than the window, merged inside it.
        self.git("switch", "-q", "main")
        self.git("merge", "-q", "--no-ff", "side", "-m", "Merge pull request #1 from o/side", days_ago=10)
        rows, _, _ = self.growth()
        self.assertEqual(rows["a.go"], (20, 10, 1))

    def test_a_shallow_clone_says_it_has_no_history(self):
        self.commit(90, {"a.go": text(10)})
        self.pr(1, 5, {"a.go": text(20)})
        clone = pathlib.Path(self._dir.name) / "clone"
        subprocess.run(["git", "clone", "-q", "--depth", "1", f"file://{self.root}", str(clone)],
                       check=True, capture_output=True)
        rows, has_history = health.growth(clone, health.product_files(clone), SINCE)
        self.assertFalse(has_history)
        self.assertEqual(rows, [("a.go", 20, None, None)])
        section = "\n".join(health.growth_section(rows, has_history))
        self.assertIn("doesn't reach 30 days back", section)
        self.assertNotIn("new", section)

    def test_tests_generated_code_and_the_style_guide_are_left_out(self):
        kept = ["a.go", "db/gen/hand.go", "frontend/src/lib/a.ts", "frontend/src/lib/A.svelte"]
        left = ["a_test.go", "game/testdata/x.go", "frontend/src/lib/a.test.ts",
                "frontend/tests/e2e/a.ts", "frontend/src/lib/XProbe.svelte",
                "frontend/src/lib/lineTestKit.ts", "frontend/src/lib/testing/html.ts",
                "frontend/src/routes/dev/styleguide/+page.svelte", "frontend/vite.config.ts",
                "notes.md"]
        generated = {"db/gen/q.sql.go": "// Code generated by sqlc. DO NOT EDIT.\n",
                     "frontend/src/lib/v.ts": "// GENERATED from x.json by make. Do not edit it:\n",
                     "slow.go": "//go:build integration\n"}
        self.commit(1, {**{p: "x\n" for p in kept + left}, **generated})
        self.assertEqual(sorted(health.product_files(self.root)), sorted(kept))


class Copies(unittest.TestCase):
    def run_of(self, lines):
        return "".join(f"const v{n} = {n};\n" for n in range(lines))

    def test_a_repeated_run_is_found_with_both_places_and_its_share(self):
        files = {"a.ts": "let a;\n" + self.run_of(12) + "let b;\n",
                 "b.ts": "let c;\nlet d;\n" + self.run_of(12)}
        share, blocks = health.copies(files)
        self.assertEqual(blocks, [(12, ("a.ts", 2), ("b.ts", 3))])
        self.assertAlmostEqual(share, 24 / 28)

    def test_a_third_copy_of_a_run_does_not_fill_more_rows(self):
        files = {name: f"let {name[0]};\n" + self.run_of(10) for name in ("a.ts", "b.ts", "c.ts")}
        _, blocks = health.copies(files)
        self.assertEqual(blocks, [(10, ("a.ts", 2), ("b.ts", 2))])

    def test_nine_lines_are_not_a_copy_and_a_file_may_copy_itself(self):
        self.assertEqual(health.copies({"a.ts": self.run_of(9), "b.ts": self.run_of(9)}), (0.0, []))
        _, blocks = health.copies({"a.ts": self.run_of(10) + "gap;\n" + self.run_of(10)})
        self.assertEqual(blocks, [(10, ("a.ts", 1), ("a.ts", 12))])

    def test_imports_comments_and_blank_lines_neither_count_nor_break_a_run(self):
        head = "import {\n\ta,\n\tb\n} from './x';\nimport './y';\n" * 4
        noise = "\n// a note\n/* a\n block */\n<!-- html\n-->\n{/* svelte */}\n"
        self.assertEqual(health.code_lines(head + noise), [])
        self.assertEqual(health.code_lines("/* c */ x = 1; // why\nu = 'http://y';\n"),
                         [(1, "x = 1;"), (2, "u = 'http://y';")])
        spread = "".join(f"const v{n} = {n};\n{noise}" for n in range(10))
        _, blocks = health.copies({"a.ts": head + self.run_of(10), "b.ts": head + spread})
        self.assertEqual([b[0] for b in blocks], [10])


class Functions(unittest.TestCase):
    def test_eslint_measures_functions_inside_svelte_files_and_ignores_excuses(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            src = root / "frontend/src/routes/[id]"
            src.mkdir(parents=True)
            os.symlink(REPO / "frontend/node_modules", root / "frontend/node_modules")
            ifs = "".join(f"\tif (n === {i}) n++;\n" for i in range(health.COMPLEXITY))
            body = "".join(f"\tn += {i};\n" for i in range(health.FUNCTION_LINES))
            (src / "A b.svelte").write_text(
                '<script lang="ts">\n'
                "// eslint-disable-next-line complexity -- excused\n"
                f"function tangled(n: number) {{\n{ifs}\treturn n;\n}}\n"
                f"function long(n: number) {{\n{body}\treturn n;\n}}\n"
                "function fine() {}\n</script>\n", encoding="utf-8")
            path = "frontend/src/routes/[id]/A b.svelte"
            rows, unread = health.functions(root, health.run_eslint(root), {path: ""})
        self.assertEqual(unread, [])
        self.assertEqual([(r[2], r[3], r[4]) for r in rows],
                         [("tangled", health.COMPLEXITY + 1, None), ("long", None, health.FUNCTION_LINES + 3)])
        self.assertIn("routes/[id]/A b.svelte:", "\n".join(health.functions_section(rows, unread)))


    def test_a_file_eslint_cannot_parse_is_named(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "frontend/src").mkdir(parents=True)
            os.symlink(REPO / "frontend/node_modules", root / "frontend/node_modules")
            (root / "frontend/src/broken.ts").write_text("function (\n", encoding="utf-8")
            rows, unread = health.functions(root, health.run_eslint(root), {"frontend/src/broken.ts": ""})
        self.assertIn("not parsed, so not counted: broken.ts",
                      "\n".join(health.functions_section(rows, unread)))

    def test_a_failed_run_says_what_went_wrong(self):
        with tempfile.TemporaryDirectory() as tmp:
            (pathlib.Path(tmp) / "frontend").mkdir()
            with self.assertRaisesRegex(RuntimeError, "Cannot find package"):
                health.run_eslint(pathlib.Path(tmp))


class Exceptions(Repo):
    def test_directives_are_read_by_rule_and_prose_about_them_is_not(self):
        for line, want in (
                ("x() //nolint:funlen,gosec // why", ("nolint", ["funlen", "gosec"])),
                ("x() // nolint", ("nolint", ["(all)"])),
                ("// eslint-disable-next-line a/b, c -- why", ("eslint", ["a/b", "c"])),
                ("/* eslint-disable */", ("eslint", ["(all)"])),
                ("<!-- eslint-disable-next-line svelte/no-at-html-tags -- why -->",
                 ("eslint", ["svelte/no-at-html-tags"])),
                ("// eslint-disable comments say why", None),
                ("// nolint directives need a reason", None),
                ("// see nolintlint", None)):
            with self.subTest(line=line):
                self.assertEqual(health.rules_excused(line), want)

    def test_past_counts_are_unknown_not_zero_when_history_is_short(self):
        section = "\n".join(health.exceptions_section({("nolint", "dupl"): 2}, None))
        self.assertIn("nolint 2 (?): dupl 2 (?)", section)
        self.assertNotIn("(0)", section)

    def test_counts_now_and_thirty_days_ago(self):
        self.commit(90, {"a.go": "a() //nolint:dupl // x\nb() //nolint:dupl // x\n"})
        self.commit(5, {"a.go": "a() //nolint:funlen\n",
                        "b [1].svelte": "<!-- eslint-disable-next-line r -->\n"})
        base = health.base_commit(self.root, SINCE)
        then, now = health.exceptions(self.root, base), health.exceptions(self.root)
        self.assertEqual(then, {("nolint", "dupl"): 2})
        self.assertEqual(now, {("nolint", "funlen"): 1, ("eslint", "r"): 1})
        section = "\n".join(health.exceptions_section(now, then))
        self.assertIn("nolint 1 (2): funlen 1 (0), dupl 0 (2)", section)


class OneScreen(unittest.TestCase):
    def test_each_list_is_cut_to_its_top_few(self):
        many = range(50)
        for name, section, most in (
                ("files", health.growth_section([(f"{n}.go", 9, 9, 1) for n in many], True), 12),
                ("copies", health.copies_section(0.5, [(10, ("a", n), ("b", n)) for n in many]), 7),
                ("functions", health.functions_section([("a", n, "f", 16, None) for n in many], []), 10)):
            with self.subTest(name):
                self.assertEqual(len(section), most)


class Report(Repo):
    def setUp(self):
        super().setUp()
        (self.root / "docs/work").mkdir(parents=True)
        shutil.copy(REPO / "docs/work/tracker.py", self.root / "docs/work/tracker.py")
        sightings = "".join(f"- 2026-06-0{n} (#{n}, open): here\n" for n in (1, 2, 3))
        for folder, name, lines in (("seen", "marked", sightings), ("later", "late", sightings),
                                    ("seen", "twice", "".join(sightings.splitlines(True)[:2]))):
            self.write(f"docs/work/{folder}/{name}.md",
                       f"---\ntitle: The {name} one\norder: 1\n---\n\n## Sightings\n\n{lines}")
        self.commit(90, {"a.go": text(3)})

    def test_causes_are_the_ones_the_tracker_marks(self):
        self.assertEqual(health.recurring_causes(self.root), [
            ("later/late.md", "The late one", 3), ("seen/marked.md", "The marked one", 3)])

    def test_the_report_holds_every_section_even_when_eslint_cannot_run(self):
        def broken(_root):
            raise RuntimeError("no node")
        out = health.report(self.root, NOW, lint=broken)
        for heading in ("GROWING FILES", "COPIED FRONTEND CODE", "could not run ESLint: no node",
                        "LINTER EXCEPTIONS", "RECURRING CAUSES", "The marked one"):
            self.assertIn(heading, out)
        self.assertNotIn("The twice one", out)
        self.assertLessEqual(len(out.splitlines()), 60)


if __name__ == "__main__":
    unittest.main()
