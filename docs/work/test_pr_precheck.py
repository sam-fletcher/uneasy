#!/usr/bin/env python3
"""Tests for pr_precheck.py: the pure parts, the report, and the exit status.

Run with `make test-tooling` (part of `make check-fast`). No GitHub and no
network: the CLI cases read a saved PR from a temporary file, or fake `gh`.
"""

import contextlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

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
    """A saved PR with nothing wrong in it, for the report and CLI cases."""
    data = {
        "number": 999, "title": "Fixture", "state": "OPEN",
        "head": "claude/fixture", "head_oid": "a" * 40, "base": "main",
        "body": "## Why\n\nA plain body.\n\n## For the owner\n\nNo open questions.\n",
        "commits": [], "note": "",
        "diff": "", "checks": [{"name": "check", "bucket": "pass", "link": ""}],
        "behind": 0, "specs": {},
    }
    data.update(overrides)
    return data


def completed(returncode=0, stdout="", stderr=""):
    return subprocess.CompletedProcess(args=[], returncode=returncode,
                                       stdout=stdout, stderr=stderr)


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
    def test_edit_of_an_entry_is_flagged_and_an_added_one_is_not(self):
        lines, flagged = pc.tracker_entries([
            ("A", "docs/work/notes/mine.md"),
            ("M", "docs/work/questions/someone-elses.md"),
            ("M", "docs/work/README.md"),
            ("A", "docs/work/next/new-item.md"),
            ("M", "frontend/src/x.ts"),
        ], "")
        self.assertEqual(flagged, 1)
        text = "\n".join(lines)
        # Notes are retired: one an older PR adds is listed, never flagged.
        self.assertIn("A  docs/work/notes/mine.md", text)
        self.assertIn("edited  docs/work/questions/someone-elses.md  FLAG", text)
        self.assertIn("M  docs/work/README.md", text)
        self.assertNotIn("frontend/src", text)

    def test_deleting_leftover_notes_or_a_read_coord_hand_over_is_not_flagged(self):
        lines, flagged = pc.tracker_entries([
            ("D", "docs/work/notes/old.md"),
            ("D", "docs/work/coord/2026-12-06.md"),
        ], "")
        self.assertEqual(flagged, 0)
        self.assertIn("D  docs/work/coord/2026-12-06.md", "\n".join(lines))

    def test_deleted_item_named_by_the_body_is_a_finished_item_not_a_flag(self):
        note = "Finishes `gate-prepare-plan` and leaves the rest."
        lines, flagged = pc.tracker_entries([
            ("D", "docs/work/next/gate-prepare-plan.md"),
            ("D", "docs/work/next/unrelated-item.md"),
        ], note)
        self.assertEqual(flagged, 1)
        text = "\n".join(lines)
        self.assertIn("deleted docs/work/next/gate-prepare-plan.md  finished item", text)
        self.assertNotIn("gate-prepare-plan.md  FLAG", text)
        self.assertIn("unrelated-item.md  FLAG", text)

    def test_an_item_is_named_by_its_words_not_only_its_slug(self):
        # The notes write the title, not the slug: "Gate prepare-plan and refresh-assets".
        note = "# Gate prepare-plan and refresh-assets; close the resolve races"
        self.assertTrue(pc.names_item("gate-prepare-plan-and-refresh-assets", note))
        self.assertTrue(pc.names_item("resolve-and-pass-focus-races", "close the resolve, pass-focus races"))
        self.assertTrue(pc.names_item("at-risk-line-own-retinue-only", "the owner's retinue, at-risk line, only"))

    def test_an_item_whose_words_are_not_all_named_is_flagged(self):
        self.assertFalse(pc.names_item("gate-prepare-plan-and-refresh-assets", "gate only"))
        _, flagged = pc.tracker_entries(
            [("D", "docs/work/next/gate-prepare-plan.md")], "gate only")
        self.assertEqual(flagged, 1)

    def test_deleted_question_is_flagged_even_if_named(self):
        _, flagged = pc.tracker_entries(
            [("D", "docs/work/questions/q.md")], "answered in q")
        self.assertEqual(flagged, 1)

    def test_no_docs_work_files(self):
        lines, flagged = pc.tracker_entries([("M", "frontend/src/x.ts")], "")
        self.assertEqual((lines, flagged), (["  no files under docs/work/"], 0))


class LaterItems(unittest.TestCase):
    def test_a_sighting_is_not_flagged_but_an_unnamed_cause_is(self):
        diff = (diff_for("docs/work/seen/new.md", "@@ -0,0 +1 @@", "+x", new=True)
                + diff_for("docs/work/seen/old.md", "@@ -1 +1,2 @@", " a", "+b"))
        text = "\n".join(pc.render(pr(diff=diff))[0])
        self.assertIn("edited  docs/work/seen/old.md  (any PR may add", text)
        self.assertIn("FLAG: docs/work/seen/new.md is new", text)
        self.assertNotIn("old.md  FLAG", text)

    def test_a_fixed_cause_is_deleted_quietly_only_when_named(self):
        files = [("D", "docs/work/seen/two-lines-for-one-failure.md")]
        self.assertEqual(pc.tracker_entries(files, "Fixes two-lines-for-one-failure")[1], 0)
        self.assertEqual(pc.tracker_entries(files, "Fixes something else")[1], 1)

    def test_a_new_or_edited_later_item_is_treated_like_a_next_one(self):
        diff = (diff_for("docs/work/later/rare.md", "@@ -0,0 +1 @@", "+x", new=True)
                + diff_for("docs/work/later/old.md", "@@ -1 +1 @@", "-a", "+b"))
        text = "\n".join(pc.render(pr(diff=diff))[0])
        self.assertIn("added   docs/work/later/rare.md", text)
        self.assertIn("edited  docs/work/later/old.md  FLAG: edits an item", text)
        self.assertIn("FLAG: docs/work/later/rare.md is new", text)


class E2eMapping(unittest.TestCase):
    def test_route_labels_map_the_url_and_skip_groups(self):
        self.assertEqual(pc.name_pattern("frontend/src/routes/table/[id]/+page.svelte")[0],
                         "/table/")
        self.assertEqual(pc.name_pattern("frontend/src/routes/dev/styleguide/+page.svelte")[0],
                         "/dev/styleguide/")
        self.assertEqual(pc.name_pattern("frontend/src/routes/(app)/settings/+page.svelte")[0],
                         "/settings/")
        self.assertEqual(pc.name_pattern("frontend/src/routes/+page.svelte")[0], "/")
        self.assertEqual(pc.name_pattern("frontend/src/routes/+layout.svelte")[0], "/")

    def test_root_route_matches_a_quoted_slash_only(self):
        _, pattern = pc.name_pattern("frontend/src/routes/+page.svelte")
        self.assertTrue(pattern.search("await page.goto('/')"))
        self.assertTrue(pattern.search('page.goto("/?x=1")'))
        self.assertFalse(pattern.search("await page.goto('/table/abc')"))

    def test_route_pattern_matches_the_url_not_the_word(self):
        _, pattern = pc.name_pattern("frontend/src/routes/table/[id]/+page.svelte")
        self.assertTrue(pattern.search("await page.goto(`/table/${tableId}`)"))
        self.assertFalse(pattern.search("the table shell"))

    def test_generic_basenames_are_not_matched_by_name(self):
        self.assertEqual(pc.name_pattern("frontend/src/lib/api/plans.ts"), ("plans", None))
        self.assertEqual(pc.name_pattern("frontend/src/lib/types.ts"), ("types", None))
        self.assertEqual(pc.name_pattern("frontend/src/lib/shared.ts"), ("shared", None))

    def test_a_component_name_matches_only_as_a_whole_word(self):
        specs = {
            "frontend/tests/e2e/a.spec.ts": "await page.getByText('RetinueViewer')",
            "frontend/tests/e2e/b.spec.ts": "open the RetinueView panel",
            "frontend/tests/e2e/c.spec.ts": "table_shell",
        }
        pattern = pc.name_pattern("frontend/src/lib/RetinueView.svelte")[1]
        self.assertEqual(pc.specs_mentioning(pattern, specs),
                         ["frontend/tests/e2e/b.spec.ts"])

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

    def test_head_specs_read_the_branch_so_a_spec_it_adds_counts(self):
        listing = "frontend/tests/e2e/new_one.spec.ts\nfrontend/tests/e2e/helpers/x.ts\n"
        shown = {"frontend/tests/e2e/new_one.spec.ts": "await page.goto('/table/1')"}

        def fake_run_ok(args, what):
            return listing if args[1] == "ls-tree" else shown[args[-1].split(":", 1)[1]]

        with mock.patch.object(pc, "run_ok", side_effect=fake_run_ok):
            self.assertEqual(pc.head_specs("f" * 40), shown)


class CiAndPublicRepo(unittest.TestCase):
    def test_pending_is_not_a_failure_and_fail_wins(self):
        self.assertEqual(pc.ci_state([{"bucket": "pass"}, {"bucket": "pending"}]), "pending")
        self.assertEqual(pc.ci_state([{"bucket": "pending"}, {"bucket": "fail"}]), "fail")
        self.assertEqual(pc.ci_state([{"bucket": "pass"}, {"bucket": "skipping"}]), "pass")

    def test_personal_path_hits_added_lines_only(self):
        data = pr(diff=diff_for("docs/x.md", "@@ -1 +1,2 @@", "-" + PERSONAL, "+" + PERSONAL,
                                "+cites _RULES"))
        hits = [(t, w) for t, w, _, _, _ in pc.public_hits(data)]
        self.assertEqual(hits, [("personal path", "docs/x.md:1"), ("_RULES", "docs/x.md:2")])

    def test_personal_path_in_body_and_commit_messages(self):
        data = pr(body="line\n" + PERSONAL,
                  commits=[{"oid": "abcdef123456", "headline": "h",
                            "body": "x\n" + PERSONAL}])
        where = [w for t, w, _, _, _ in pc.public_hits(data) if t == "personal path"]
        # The headline is line 1 of a commit message.
        self.assertEqual(where, ["PR body:2", "commit abcdef1:3"])

    def test_adr_needs_a_word_boundary(self):
        data = pr(body="see adr/DECISIONS.md\npadr/ no")
        self.assertEqual([w for t, w, _, _, _ in pc.public_hits(data) if t == "adr/"],
                         ["PR body:1"])


def cancelled_run(number, started, ended):
    return {"databaseId": number, "status": "completed", "conclusion": "cancelled",
            "createdAt": f"2026-12-16T{started}:00Z", "startedAt": f"2026-12-16T{started}:00Z",
            "updatedAt": f"2026-12-16T{ended}:00Z", "url": f"https://x/{number}"}


class CiHistory(unittest.TestCase):
    def test_a_branch_that_only_ever_timed_out_is_flagged(self):
        # #534: a superseded run is newest; the one before it hit the job's limit.
        runs = [cancelled_run(1, "18:00", "18:28"), cancelled_run(2, "19:00", "19:22")]
        answers = {
            "runs/2/jobs": {"jobs": [{"id": 20, "conclusion": "cancelled"}]},
            "check-runs/20/annotations": [{"message": "The operation was canceled."}],
            "runs/1/jobs": {"jobs": [{"id": 10, "conclusion": "cancelled"}]},
            "check-runs/10/annotations": [
                {"message": "The job has exceeded the maximum execution time of 30m0s"}],
        }

        def fake_run_ok(args, what):
            if args[1] == "run":
                return json.dumps(runs)
            return json.dumps(next(v for k, v in answers.items() if args[2].endswith(k)))

        with mock.patch.object(pc, "run_ok", side_effect=fake_run_ok):
            history = pc.ci_history("claude/x")
        lines, _ = pc.render(pr(
            ci_history=history, now="2026-12-16T20:30:00+00:00",
            checks=[{"name": "integration", "bucket": "pending", "startedAt": "2026-12-16T20:06:00Z"}]))
        text = "\n".join(lines)
        self.assertIn("checks running for 24 min", text)
        self.assertIn("FLAG: no CI run on this branch has ever passed", text)
        self.assertIn("last CI result was a timeout: https://x/1", text)

    def test_runs_a_quick_push_cancelled_are_not_flagged(self):
        runs = [cancelled_run(1, "17:34", "17:35"), cancelled_run(2, "17:35", "17:36")]
        with mock.patch.object(pc, "run_ok", return_value=json.dumps(runs)) as run_ok:
            history = pc.ci_history("claude/x")
        self.assertEqual(history, {"ended": 0, "passed": False, "timed_out": None})
        self.assertEqual(run_ok.call_count, 1)  # nothing asked about their jobs

    def test_a_first_run_still_going_is_not_flagged(self):
        with mock.patch.object(pc, "run_ok", return_value="[]"):
            history = pc.ci_history("claude/new")
        lines, _ = pc.render(pr(
            ci_history=history, checks=[{"name": "check", "bucket": "pending",
                                         "startedAt": "0001-01-01T00:00:00Z"}]))
        text = "\n".join(lines)
        self.assertIn("checks still running", text)
        self.assertNotIn("FLAG", text.split("== 2.")[0])


class IndependentRead(unittest.TestCase):
    """Section 7, on a real repository: what is compared is the PR's own change."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        self.git("init", "-q", "-b", "main")
        self.commit("app.go", "load()\nsave()\nreply()\n")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("switch", "-q", "-c", "work")

    def git(self, *args):
        return subprocess.run(
            ["git", "-C", str(self.root), "-c", "user.name=t", "-c", "user.email=t@example.com",
             *args], check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, path, text):
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(text)
        self.git("add", path)
        self.git("commit", "-q", "-m", path)
        return self.git("rev-parse", "HEAD")

    def section(self, line, head, said="2099-01-01T00:00:00Z"):
        comments = [
            {"authorAssociation": "OWNER", "createdAt": said, "body": f"Reviewed.\n{line}"},
            {"authorAssociation": "NONE", "createdAt": "2099-02-01T00:00:00Z",
             "body": "Independent read: none needed (a stranger's say-so)"}]
        with mock.patch.object(pc, "REPO", self.root):
            data = pr(state="OPEN", base="main", head_oid=head, comments=comments)
            data["read"] = pc.gather_read(data)
        lines, _ = pc.render(data)
        return "\n".join(lines).split("== 7. Last independent read ==")[1]

    def test_a_rebase_is_quiet_and_a_later_commit_is_flagged(self):
        read_sha = self.commit("app.go", "load()\nsave()\nreply()\nlog()\n")
        self.git("switch", "-q", "main")
        self.commit("other.go", "main moved on\n")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("switch", "-q", "work")
        self.git("rebase", "-q", "main")
        line = f"Independent read: `{read_sha}`"
        self.assertIn("is the same at the head", self.section(line, self.git("rev-parse", "HEAD")))

        self.commit("docs/note.md", "a note\n")
        text = self.section(line, self.commit(".claude/skills/pr/SKILL.md", "new line\n"))
        self.assertIn("1 file(s) changed since", text)
        self.assertIn(".claude/skills/pr/SKILL.md", text)

    def test_a_check_moved_past_the_save_is_flagged(self):
        read_sha = self.commit("app.go", "load()\ncheck()\nsave()\nreply()\n")
        head = self.commit("app.go", "load()\nsave()\ncheck()\nreply()\n")
        self.assertIn("    app.go", self.section(f"Independent read: {read_sha}", head))

    def test_none_needed_expires_when_the_head_is_newer(self):
        head = self.commit("app.go", "load()\n")
        line = "Independent read: none needed (a typo)"
        self.assertEqual(self.section(line, head).strip(), "none needed (a typo)")
        self.assertIn("FLAG: none needed (a typo)",
                      self.section(line, head, said="2000-01-01T00:00:00Z"))

    def test_no_line_is_none_recorded(self):
        head = self.git("rev-parse", "HEAD")
        self.assertEqual(self.section("Looks fine.", head).strip(), "none recorded")


class Window(unittest.TestCase):
    def test_a_match_far_into_a_long_line_is_shown_with_ellipses_either_side(self):
        text = "x" * 300 + "DESIGN_PRINCIPLES" + "y" * 300
        start = text.index("DESIGN_PRINCIPLES")
        shown = pc.window(text, start, start + len("DESIGN_PRINCIPLES"))
        self.assertIn("DESIGN_PRINCIPLES", shown)
        self.assertTrue(shown.startswith("…") and shown.endswith("…"))
        self.assertLessEqual(len(shown), pc.SHOW_CHARS + 2)

    def test_a_match_near_the_start_has_no_leading_ellipsis(self):
        text = "_RULES " + "z" * 400
        shown = pc.window(text, 0, len("_RULES"))
        self.assertTrue(shown.startswith("_RULES"))
        self.assertTrue(shown.endswith("…"))

    def test_a_match_near_the_end_has_no_trailing_ellipsis(self):
        text = "z" * 400 + " adr/"
        start = text.index("adr/")
        shown = pc.window(text, start, start + 4)
        self.assertTrue(shown.endswith("adr/"))
        self.assertTrue(shown.startswith("…"))

    def test_a_short_line_is_shown_whole(self):
        self.assertEqual(pc.window("  see _RULES  ", 6, 12), "see _RULES")

    def test_the_report_shows_the_term_of_a_clipped_hit(self):
        diff = diff_for("docs/work/questions/q.md", "@@ -0,0 +1 @@",
                        "+" + "p" * 300 + " _RULES", new=True)
        lines, failed = pc.render(pr(diff=diff))
        hit = [line for line in lines if "_RULES" in line and "[" in line]
        self.assertEqual(len(hit), 1)
        self.assertFalse(failed)


class Report(unittest.TestCase):
    def test_a_merged_pr_skips_the_count_and_says_so(self):
        lines, _ = pc.render(pr(state="MERGED", behind=None))
        text = "\n".join(lines)
        self.assertIn("merged: skipped; nothing left to rebase", text)
        self.assertNotIn("commit(s) missing", text)

    def test_an_open_pr_counts_what_it_is_missing(self):
        lines, _ = pc.render(pr(behind=6))
        self.assertIn("6 origin/main commit(s) missing from claude/fixture", "\n".join(lines))

    def test_a_stacked_pr_counts_what_its_base_branch_gained(self):
        lines, _ = pc.render(pr(base="claude/prologue-rounds", base_behind=3))
        text = "\n".join(lines)
        self.assertIn("3 origin/claude/prologue-rounds commit(s) missing from claude/fixture: "
                      "the PR it's stacked on has moved", text)
        self.assertIn("git rebase --onto", text)

    def test_a_stacked_pr_with_its_base_in_it_is_up_to_date(self):
        lines, _ = pc.render(pr(base="claude/prologue-rounds", base_behind=0))
        self.assertIn("up to date: no origin/claude/prologue-rounds commits missing",
                      "\n".join(lines))

    def test_a_stacked_pr_whose_base_branch_is_gone_says_so_in_one_line(self):
        lines, _ = pc.render(pr(base="claude/gone", base_behind=None, base_gone=True))
        gone = [line for line in lines if "origin/claude/gone does not exist" in line]
        self.assertEqual(len(gone), 1)

    def test_a_pr_into_main_gets_no_base_line(self):
        lines, _ = pc.render(pr(base="main", base_behind=5))
        self.assertEqual(sum("origin/main" in line for line in lines), 1)

    def test_a_merged_stacked_pr_skips_the_base_line(self):
        lines, _ = pc.render(pr(state="MERGED", base="claude/x", base_behind=4, behind=None))
        self.assertNotIn("stacked on", "\n".join(lines))

    def test_a_third_pr_in_a_stack_is_warned_about(self):
        lines, _ = pc.render(pr(base="claude/two", base_behind=0,
                                below=[{"number": 2, "baseRefName": "claude/one"}]))
        self.assertIn("WARNING: stacked more than two deep: #2", "\n".join(lines))

    def test_a_second_pr_in_a_stack_is_not(self):
        lines, _ = pc.render(pr(base="claude/one", base_behind=0,
                                below=[{"number": 1, "baseRefName": "main"}]))
        self.assertNotIn("WARNING", "\n".join(lines))

    def test_a_none_entry_is_listed_for_a_hand_check(self):
        lines, _ = pc.render(pr(
            diff=diff_for("frontend/src/lib/Solo.svelte", "@@ -0,0 +1 @@", "+<p/>", new=True),
            specs={"frontend/tests/e2e/x.spec.ts": "nothing relevant"}))
        text = "\n".join(lines)
        self.assertIn("NONE: no spec names these, checked by hand (1):", text)
        self.assertIn("    frontend/src/lib/Solo.svelte", text)


def body_with(for_owner):
    return ("## Why\n\nStuff.\n\n## Evidence\n\nTests.\n\n"
            f"## For the owner\n\n{for_owner}\n\n## Merge danger\n\nNone.\n")


def added(*paths):
    return [("A", path) for path in paths]


class NamedEntries(unittest.TestCase):
    """Section 6: the body's For the owner names every new item and question."""

    def check(self, body, files=(), questions=(), note=""):
        return pc.named_entries_lines(body, note, list(files), list(questions))

    def test_every_new_file_named_is_clean(self):
        body = body_with("- Question: `docs/work/questions/which-one.md` — which one?\n"
                         "- Filed: `docs/work/next/stray-gap.md`, the gap left")
        lines, flagged = self.check(body, added("docs/work/questions/which-one.md",
                                                "docs/work/next/stray-gap.md"), ["which-one.md"])
        self.assertEqual(flagged, 0)
        self.assertIn("named   docs/work/next/stray-gap.md", "\n".join(lines))

    def test_a_new_item_or_question_not_named_is_flagged(self):
        lines, flagged = self.check(body_with("No open questions."),
                                    added("docs/work/next/lost.md", "docs/work/questions/q.md"),
                                    ["q.md"])
        self.assertEqual(flagged, 2)
        self.assertIn("FLAG: docs/work/next/lost.md is new", "\n".join(lines))

    def test_a_name_elsewhere_in_the_body_does_not_count(self):
        body = "## Why\n\nFiles `docs/work/next/x.md`.\n\n" + body_with("None.")
        self.assertEqual(self.check(body, added("docs/work/next/x.md"))[1], 1)

    def test_a_name_inside_a_longer_name_does_not_count(self):
        body = body_with("- Filed: `docs/work/next/big-x.md`")
        self.assertEqual(self.check(body, added("docs/work/next/x.md"))[1], 1)

    def test_a_named_question_missing_from_the_branch_is_flagged(self):
        lines, flagged = self.check(body_with("- [`gone.md`](docs/work/questions/gone.md)"),
                                    questions=["other.md"])
        self.assertEqual(flagged, 1)
        self.assertIn("FLAG: questions/gone.md is named", "\n".join(lines))

    def test_an_answered_question_the_pr_deletes_may_be_named(self):
        # A design PR deletes the questions it answers and says so in For the owner.
        body = body_with("- Answered: `docs/work/questions/settled.md`\n"
                         "- Still open: `docs/work/questions/nowhere.md`")
        lines, flagged = self.check(body, [("D", "docs/work/questions/settled.md")])
        self.assertEqual(flagged, 1)
        text = "\n".join(lines)
        self.assertNotIn("settled.md", text)
        self.assertIn("FLAG: questions/nowhere.md is named", text)

    def test_a_body_without_the_section_is_flagged(self):
        lines, flagged = self.check("## Why\n\nStuff.\n")
        self.assertEqual(flagged, 1)
        self.assertIn('no "For the owner" section', "\n".join(lines))

    def test_nothing_added_and_nothing_linked_is_clean(self):
        lines, flagged = self.check(body_with("No open questions."))
        self.assertEqual((lines, flagged), (["  no new item or question files"], 0))

    def test_only_next_and_questions_need_links(self):
        files = added("docs/work/coord/2026-12-14.md", "docs/work/notes/mine.md",
                      "docs/work/next/sub/x.md", "frontend/src/x.ts")
        self.assertEqual(self.check(body_with("None."), files)[1], 0)

    def test_an_older_pr_with_a_note_is_judged_by_body_and_note_together(self):
        # PRs opened before notes were retired name their files in the note.
        note = ("## Open questions for the owner\n\n- `docs/work/questions/q.md`\n\n"
                "## Noticed, not fixed\n\n- filed as `docs/work/next/later.md`\n")
        files = added("docs/work/notes/mine.md", "docs/work/questions/q.md",
                      "docs/work/next/later.md")
        lines, flagged = self.check(body_with("See the note."), files, ["q.md"], note=note)
        self.assertEqual(flagged, 0, msg=lines)

    def test_the_same_pr_with_or_without_a_note_reports_alike(self):
        body = body_with("- Question: [`q.md`](docs/work/questions/q.md)")
        files = added("docs/work/questions/q.md")
        without = self.check(body, files, ["q.md"])
        with_note = self.check(body, files + added("docs/work/notes/mine.md"), ["q.md"],
                               note="## What changed and why\n\nStuff.\n")
        self.assertEqual(without, with_note)
        self.assertEqual(without[1], 0)

    def test_the_report_has_the_section(self):
        lines, failed = pc.render(pr(
            diff=diff_for("docs/work/next/lost.md", "@@ -0,0 +1 @@", "+x", new=True)))
        text = "\n".join(lines)
        self.assertIn("== 6. New items and questions", text)
        self.assertIn("FLAG: docs/work/next/lost.md is new", text)
        self.assertFalse(failed)


TOO_LARGE = ("HTTP 406: Sorry, the diff exceeded the maximum number of files (300). "
             "Consider using 'List pull requests files' API or locally cloning the repository "
             "instead.\nPullRequest.diff too_large")
HEAD = "b" * 40
MERGE = "c" * 40


class PrDiff(unittest.TestCase):
    """gh pr diff, and the fallback to git when GitHub refuses a diff of over 300 files."""

    def read(self, data, gh_result):
        """(diff, note, the git commands run) for `data`, with gh pr diff answering gh_result."""
        git_calls = []

        def fake_run_ok(args, what):
            git_calls.append(args)
            return "git diff output\n"

        with mock.patch.object(pc, "sh", return_value=gh_result), \
                mock.patch.object(pc, "run_ok", side_effect=fake_run_ok):
            diff, note = pc.pr_diff(data)
        return diff, note, git_calls

    def test_a_diff_gh_prints_is_used_as_it_is(self):
        self.assertEqual(self.read(pr(), completed(0, "gh diff\n")), ("gh diff\n", "", []))

    def test_too_large_on_an_open_pr_diffs_the_range_from_git(self):
        diff, note, git_calls = self.read(pr(head_oid=HEAD), completed(1, "", TOO_LARGE))
        self.assertEqual(diff, "git diff output\n")
        self.assertEqual(git_calls, [["git", "diff", "-M", "--no-color", "--no-ext-diff",
                                      "--src-prefix=a/", "--dst-prefix=b/",
                                      f"origin/main...{HEAD}"]])
        self.assertIn("300 files", note)

    def test_too_large_on_a_merged_pr_diffs_from_the_merge_commits_first_parent(self):
        # The three-dot form against the current base would be empty: the base now holds the head.
        data = pr(state="MERGED", head_oid=HEAD, merge_oid=MERGE)
        _, _, git_calls = self.read(data, completed(1, "", TOO_LARGE))
        self.assertEqual(git_calls[0][-1], f"{MERGE}^1...{HEAD}")

    def test_a_merged_pr_with_no_merge_commit_is_unreadable(self):
        data = pr(state="MERGED", head_oid=HEAD, merge_oid=None)
        with self.assertRaisesRegex(pc.PrecheckError, "no merge commit"):
            self.read(data, completed(1, "", TOO_LARGE))

    def test_any_other_gh_failure_is_an_error_and_git_is_not_asked(self):
        with mock.patch.object(pc, "sh", return_value=completed(1, "", "HTTP 404: Not Found")), \
                mock.patch.object(pc, "run_ok") as run_ok:
            with self.assertRaisesRegex(pc.PrecheckError, "gh pr diff 999 failed: HTTP 404"):
                pc.pr_diff(pr())
        run_ok.assert_not_called()

    def test_git_diff_output_parses_like_gh_pr_diff(self):
        # A rename and a new file, as git prints them with the flags the fallback passes.
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)

            def git(*args):
                return subprocess.run(
                    ["git", "-C", tmp, "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
                    check=True, capture_output=True, text=True).stdout

            git("init", "-q")
            (root / "a.txt").write_text("one\ntwo\n")
            git("add", "a.txt")
            git("commit", "-q", "-m", "base")
            git("mv", "a.txt", "b.txt")
            (root / "c.txt").write_text("new\n")
            git("add", "c.txt")
            git("commit", "-q", "-m", "head")
            diff = git("diff", "-M", "--no-color", "--no-ext-diff", "--src-prefix=a/",
                       "--dst-prefix=b/", "HEAD~1", "HEAD")
        self.assertEqual(pc.diff_files(diff), [("R", "b.txt"), ("A", "c.txt")])
        self.assertEqual(pc.added_lines(diff), [("c.txt", 1, "new")])

    def test_the_report_says_the_local_diff_was_used_and_why(self):
        lines, _ = pc.render(pr(diff_note="local diff: gh pr diff refused a diff over 300 files"))
        self.assertIn("  local diff: gh pr diff refused a diff over 300 files", lines)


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

    def test_a_clean_report_exits_zero(self):
        code, _ = self.run_fixture(pr())
        self.assertEqual(code, pc.EXIT_OK)

    def test_personal_path_in_the_body_exits_one(self):
        code, text = self.run_fixture(pr(body="oops " + PERSONAL))
        self.assertEqual(code, pc.EXIT_PERSONAL)
        self.assertIn("[personal path] PR body:1", text)
        self.assertIn("FAIL", text)

    def test_pending_ci_and_public_terms_exit_zero(self):
        code, text = self.run_fixture(pr(
            checks=[{"name": "check", "bucket": "pending", "link": "https://x"}],
            body="mentions _RULES and adr/ only"))
        self.assertEqual(code, pc.EXIT_OK)
        self.assertIn("pending: 0 of 1 passed; checks still running", text)
        self.assertIn("[_RULES] PR body:1", text)

    def test_a_missing_fixture_exits_two_without_a_traceback(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = pc.main(["1", "--fixture", "/nonexistent/saved.json"])
        self.assertEqual(code, pc.EXIT_UNREADABLE)
        self.assertIn("pr-precheck: cannot read fixture", err.getvalue())

    def test_missing_number_is_a_usage_error(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), self.assertRaises(SystemExit):
            pc.main([])
        self.assertIn("usage", err.getvalue())


class BaseBehindCount(unittest.TestCase):
    def test_counts_the_base_branch_commits_the_head_lacks(self):
        calls = []

        def fake_sh(args):
            calls.append(args)
            return completed(0, "abc\n")

        with mock.patch.object(pc, "sh", side_effect=fake_sh), \
                mock.patch.object(pc, "run_ok", return_value="4\n") as run_ok:
            self.assertEqual(pc.base_behind_count("claude/base", HEAD), 4)
        self.assertEqual(run_ok.call_args.args[0],
                         ["git", "rev-list", "--count", f"{HEAD}..origin/claude/base"])

    def test_a_deleted_base_branch_is_none_not_a_crash(self):
        with mock.patch.object(pc, "sh", return_value=completed(1)), \
                mock.patch.object(pc, "run_ok") as run_ok:
            self.assertIsNone(pc.base_behind_count("claude/gone", HEAD))
        run_ok.assert_not_called()

    def test_a_base_gone_from_github_is_none_even_with_a_stale_local_ref(self):
        def fake_sh(args):
            # ls-remote --exit-code finds no such head (exit 2); the stale ref is still here.
            return completed(2) if args[:2] == ["git", "ls-remote"] else completed(0, "abc\n")

        with mock.patch.object(pc, "sh", side_effect=fake_sh), \
                mock.patch.object(pc, "run_ok") as run_ok:
            self.assertIsNone(pc.base_behind_count("claude/gone", HEAD))
        run_ok.assert_not_called()


class GatherFailures(unittest.TestCase):
    """Each way GitHub or git can fail must exit 2, not 0 and not 1."""

    def exit_code(self, fake_sh=None, fake_run=None):
        err = io.StringIO()
        patches = []
        if fake_sh is not None:
            patches.append(mock.patch.object(pc, "sh", side_effect=fake_sh))
        if fake_run is not None:
            patches.append(mock.patch("subprocess.run", side_effect=fake_run))
        with contextlib.ExitStack() as stack:
            for patch in patches:
                stack.enter_context(patch)
            with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                code = pc.main(["187"])
        return code, err.getvalue()

    def test_gh_pr_view_failing_exits_two(self):
        code, err = self.exit_code(lambda args: completed(1, "", "no pull request found"))
        self.assertEqual(code, pc.EXIT_UNREADABLE)
        self.assertIn("gh pr view 187 failed: no pull request found", err)

    def test_gh_missing_exits_two_without_a_traceback(self):
        code, err = self.exit_code(fake_run=FileNotFoundError(2, "No such file", "gh"))
        self.assertEqual(code, pc.EXIT_UNREADABLE)
        self.assertIn("pr-precheck: cannot run gh", err)
        self.assertNotIn("Traceback", err)

    def test_gh_printing_non_json_exits_two(self):
        def fake(args):
            return completed(0, "<html>not json</html>", "")
        code, err = self.exit_code(fake)
        self.assertEqual(code, pc.EXIT_UNREADABLE)
        self.assertIn("did not print JSON", err)

    def test_git_fetch_failing_exits_two(self):
        view = json.dumps({
            "number": 187, "title": "t", "state": "OPEN", "body": "", "headRefName": "b",
            "headRefOid": "a" * 40, "baseRefName": "main", "commits": []})

        def fake(args):
            if args[0] == "gh" and args[1] == "pr" and args[2] == "view":
                return completed(0, view)
            if args[0] == "gh" and args[2] == "diff":
                return completed(0, "")
            if args[0] == "gh" and args[2] == "checks":
                return completed(0, "[]")
            if args[0] == "git" and args[1] == "fetch":
                return completed(1, "", "fatal: unable to access origin")
            return completed(0, "")

        code, err = self.exit_code(fake)
        self.assertEqual(code, pc.EXIT_UNREADABLE)
        self.assertIn("git fetch origin failed: fatal: unable to access origin", err)

    def test_pending_checks_json_with_exit_zero_is_read(self):
        with mock.patch.object(pc, "sh", return_value=completed(
                0, '[{"bucket": "pending", "name": "check", "link": "x"}]')):
            self.assertEqual(pc.gather_checks(188)[0]["bucket"], "pending")

    def test_failed_checks_still_print_their_json(self):
        with mock.patch.object(pc, "sh", return_value=completed(
                1, '[{"bucket": "fail", "name": "check", "link": "x"}]')):
            self.assertEqual(pc.gather_checks(188)[0]["bucket"], "fail")

    def test_a_pr_with_no_checks_has_none(self):
        with mock.patch.object(pc, "sh", return_value=completed(
                1, "", "no checks reported on the branch")):
            self.assertEqual(pc.gather_checks(5), [])


if __name__ == "__main__":
    unittest.main()
