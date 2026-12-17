#!/usr/bin/env python3
"""Tests for sync_main.sh: what it reports about merged PRs, changed skills and CI.

Run with `make test-hooks` (part of `make check-fast`). Each case builds a
throwaway origin and clone under a temporary directory and puts a fake `gh` on
PATH, so nothing touches GitHub or the real checkout. The fake gh runs the
`--jq` filter the hook passes over a canned JSON list with the real `jq`, so the
filter is tested too.
"""

import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sync_main.sh")
SESSION = "sess-1"
ASKED_BEFORE = "2026-06-01T00:00:00Z"
# Ten minutes before it: each ask reaches back that far, for GitHub's index lag.
SEARCH_FROM = "2026-05-31T23:50:00Z"

FAKE_GH = """#!/bin/sh
# Records its arguments; answers `gh pr list` from $FAKE_GH_JSON through jq.
echo "$@" >>"$FAKE_GH_LOG"
[ "${FAKE_GH_FAIL:-}" = 1 ] && { echo "gh: offline" >&2; exit 1; }
filter=""
while [ $# -gt 0 ]; do
  [ "$1" = --jq ] && filter="$2"
  shift
done
jq -r "$filter" <"$FAKE_GH_JSON"
"""

PRS = [
    {"number": 5, "title": "Into the integration branch", "baseRefName": "claude/rounds",
     "mergedAt": "2026-06-02T10:00:00Z"},
    {"number": 6, "title": "Into main", "baseRefName": "main",
     "mergedAt": "2026-06-02T11:00:00Z"},
    # Inside the overlap window, but already reported last time.
    {"number": 7, "title": "Reported last time", "baseRefName": "claude/rounds",
     "mergedAt": "2026-05-31T23:58:00Z"},
    # Inside the overlap window and never reported: GitHub hadn't indexed it yet
    # when the last ask ran.
    {"number": 8, "title": "Indexed late", "baseRefName": "claude/rounds",
     "mergedAt": "2026-05-31T23:59:00Z"},
    # `merged:>=` includes its own instant; the hook's filter must not.
    {"number": 9, "title": "On the window's edge", "baseRefName": "claude/rounds",
     "mergedAt": SEARCH_FROM},
]


def git(cwd, *args):
    subprocess.run(["git", "-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com",
                    *args], check=True, capture_output=True, text=True)


@unittest.skipUnless(shutil.which("jq") and shutil.which("git"), "needs jq and git")
class MergedIntoOtherBranches(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = os.path.realpath(tmp.name)
        origin = os.path.join(self.tmp, "origin.git")
        self.main = os.path.join(self.tmp, "main_checkout")
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", origin], check=True)
        subprocess.run(["git", "clone", "-q", origin, self.main], check=True,
                       capture_output=True)
        git(self.main, "commit", "-q", "--allow-empty", "-m", "first")
        git(self.main, "push", "-q", "origin", "main")
        self.state = os.path.join(self.main, ".git", "sync_main")
        self.worktree = os.path.join(self.tmp, "worktree")
        git(self.main, "worktree", "add", "-q", "-b", "claude/w", self.worktree)

        self.bin = os.path.join(self.tmp, "bin")
        os.mkdir(self.bin)
        gh = os.path.join(self.bin, "gh")
        with open(gh, "w") as f:
            f.write(FAKE_GH)
        os.chmod(gh, os.stat(gh).st_mode | stat.S_IEXEC)
        self.log = os.path.join(self.tmp, "gh.log")
        self.canned = os.path.join(self.tmp, "prs.json")
        with open(self.canned, "w") as f:
            json.dump(PRS, f)

    def asked_file(self):
        return os.path.join(self.state, "asked", SESSION)

    def set_asked(self, stamp):
        os.makedirs(os.path.dirname(self.asked_file()), exist_ok=True)
        with open(self.asked_file(), "w") as f:
            f.write(stamp + "\n")

    def set_reported(self, *numbers):
        os.makedirs(os.path.dirname(self.asked_file()), exist_ok=True)
        with open(self.asked_file() + ".prs", "w") as f:
            f.write("".join(f"{n}\n" for n in numbers))

    def read_asked(self):
        with open(self.asked_file()) as f:
            return f.read().strip()

    def gh_calls(self):
        """The merged-PR searches; the CI check's own `gh pr list` calls are not ours."""
        try:
            with open(self.log) as f:
                return [line for line in f.read().splitlines() if "--state merged" in line]
        except FileNotFoundError:
            return []

    def run_hook(self, cwd=None, on_prompt=False, fail=False):
        env = dict(os.environ, PATH=self.bin + os.pathsep + os.environ["PATH"],
                   FAKE_GH_LOG=self.log, FAKE_GH_JSON=self.canned)
        if fail:
            env["FAKE_GH_FAIL"] = "1"
        proc = subprocess.run(
            ["bash", HOOK] + (["--on-prompt"] if on_prompt else []),
            cwd=cwd or self.main, env=env, text=True, capture_output=True,
            input=json.dumps({"session_id": SESSION}), timeout=60)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return proc.stdout

    def test_reports_prs_merged_into_another_branch_since_the_last_check(self):
        self.set_asked(ASKED_BEFORE)
        self.set_reported(7)
        out = self.run_hook()
        self.assertIn("sync_main: merged into claude/rounds since this session last checked: "
                      "#5 Into the integration branch", out)
        self.assertIn("#8 Indexed late", out)  # inside the overlap, never reported
        self.assertNotIn("#6", out)  # merged into main: the merge commits cover it
        self.assertNotIn("#7", out)  # reported last time
        self.assertNotIn("#9", out)  # on the window's own edge
        self.assertEqual(len(self.gh_calls()), 1)
        self.assertNotEqual(self.read_asked(), ASKED_BEFORE)

    def test_a_pr_is_reported_once(self):
        self.set_asked(ASKED_BEFORE)
        self.run_hook()
        self.set_asked(ASKED_BEFORE)
        out = self.run_hook()
        self.assertNotIn("merged into", out)

    def test_the_search_reaches_ten_minutes_before_the_last_check(self):
        self.set_asked(ASKED_BEFORE)
        self.run_hook()
        self.assertIn(f"merged:>={SEARCH_FROM}", self.gh_calls()[0])

    def test_a_first_run_only_records_the_time(self):
        out = self.run_hook()
        self.assertNotIn("merged into", out)
        self.assertEqual(self.gh_calls(), [])
        self.assertRegex(self.read_asked(), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

    def test_a_failing_gh_is_quiet_and_keeps_the_old_time(self):
        self.set_asked(ASKED_BEFORE)
        out = self.run_hook(fail=True)
        self.assertNotIn("merged into", out)
        self.assertEqual(self.read_asked(), ASKED_BEFORE)

    def test_a_failing_gh_still_holds_the_two_minute_throttle(self):
        self.set_asked(ASKED_BEFORE)
        # Last asked three minutes ago: past the throttle, not old enough for the
        # two-week cleanup to delete the file.
        then = time.time() - 180
        os.utime(self.asked_file(), (then, then))
        self.run_hook(on_prompt=True, fail=True)
        self.run_hook(on_prompt=True, fail=True)
        self.assertEqual(len(self.gh_calls()), 1)

    def test_a_prompt_within_two_minutes_of_the_last_ask_does_not_call_gh(self):
        self.set_asked(ASKED_BEFORE)  # written just now, so its mtime is fresh
        self.run_hook(on_prompt=True)
        self.assertEqual(self.gh_calls(), [])

    def test_a_worktree_does_not_ask(self):
        self.set_asked(ASKED_BEFORE)
        out = self.run_hook(cwd=self.worktree)
        self.assertNotIn("merged into", out)
        self.assertEqual(self.gh_calls(), [])

    def test_a_garbled_state_file_is_replaced_not_searched(self):
        self.set_asked('x" or true')
        self.run_hook()
        self.assertEqual(self.gh_calls(), [])
        self.assertRegex(self.read_asked(), r"^\d{4}-")

    def merge_to_main(self, path):
        """Changes one file on origin's main, as a merged PR would."""
        os.makedirs(os.path.dirname(os.path.join(self.main, path)), exist_ok=True)
        with open(os.path.join(self.main, path), "w") as f:
            f.write("x\n")
        git(self.main, "add", path)
        git(self.main, "commit", "-q", "-m", "change " + path)
        git(self.main, "push", "-q", "origin", "main")

    def test_a_changed_skill_is_named(self):
        self.run_hook()  # records where main was
        self.merge_to_main(".claude/skills/review-pr/SKILL.md")
        self.merge_to_main(".claude/skills/pr/SKILL.md")
        out = self.run_hook()
        self.assertIn("skills changed on main since this session last checked: pr, review-pr. ", out)

    def test_a_merge_that_changes_no_skill_names_none(self):
        self.run_hook()
        self.merge_to_main("docs/notes.md")
        self.assertNotIn("skills changed", self.run_hook())

    def set_ci(self, *entries):
        """One ready PR whose checks are these (run id, job, conclusion, started)."""
        rollup = [{"workflowName": "ci", "name": name, "conclusion": conclusion,
                   "startedAt": f"2026-12-16T{started}Z",
                   "detailsUrl": f"https://github.com/o/r/actions/runs/{run}/job/1"}
                  for run, name, conclusion, started in entries]
        with open(self.canned, "w") as f:
            json.dump([{"number": 535, "isDraft": False, "headRefOid": "6aa1dbdf29c0",
                        "statusCheckRollup": rollup}], f)

    def test_a_cancelled_duplicate_run_is_not_an_alarm(self):
        # PR #535 while the run that was kept was still going.
        self.set_ci((51, "lint", "CANCELLED", "23:12:00"), (51, "check", "FAILURE", "23:12:03"),
                    (49, "lint", "SUCCESS", "23:12:09"), (49, "integration", "", "23:12:09"))
        self.assertNotIn("CI failed", self.run_hook())

    def test_a_failure_in_the_newest_run_is_an_alarm(self):
        self.set_ci((51, "lint", "SUCCESS", "23:12:00"),
                    (52, "lint", "FAILURE", "23:30:00"))
        self.assertIn("CI failed on ready PR #535", self.run_hook())


if __name__ == "__main__":
    sys.exit(unittest.main())
