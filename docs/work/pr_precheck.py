#!/usr/bin/env python3
"""The mechanical pre-checks of review-pr section 2, for one pull request.

    make pr-precheck N=<n>
    python3 docs/work/pr_precheck.py <n>
    python3 docs/work/pr_precheck.py <n> --fixture <saved.json>

The fixture form reads a PR saved as the JSON gather() builds, so the report
can be dry-run without GitHub or git (the tests use it).

Prints one labelled section per check, for the coordinator to read. Pending CI
is reported, never an error. The exit status is 1 only when a personal absolute
path appears in an added diff line, the PR body or a commit message: that is
never fine to publish. Everything else is for the reviewer to judge.
"""

import argparse
import json
import pathlib
import re
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent.parent
E2E_DIR = pathlib.PurePosixPath("frontend/tests/e2e")
SRC_PREFIX = "frontend/src/"
WORK_PREFIX = "docs/work/"
ENTRY_FOLDERS = {"next": "an item", "questions": "a question", "notes": "a note"}
PENDING_EXIT = 8  # `gh pr checks` exits 8 while checks are still running.
VIEW_FIELDS = "number,title,state,body,headRefName,headRefOid,baseRefName,commits"
CHECK_FIELDS = "name,bucket,link"
SHOW_CHARS = 160
MAX_SPECS_SHOWN = 4

# The personal-path pattern is built from parts so this file never contains
# the text it searches for, and so its own PR does not trip the check.
PERSONAL_PATH = re.compile(re.escape("/" + "Users" + "/"))
# Each term is reported; only the personal path fails the run.
PUBLIC_TERMS = (
    ("personal path", PERSONAL_PATH),
    ("_RULES", re.compile(r"_RULES")),
    ("DESIGN_PRINCIPLES", re.compile(r"DESIGN_PRINCIPLES")),
    ("adr/", re.compile(r"(?<![\w.-])adr/")),
)

DIFF_HEADER = re.compile(r"^diff --git a/(.*) b/(.*)$")
HUNK_HEADER = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")


class PrecheckError(Exception):
    """A PR that cannot be read at all (not a failed check)."""


# ---------- pure parts: a diff, a set of files, a set of specs ----------

def diff_files(diff_text):
    """[(status, path)] for each file in a `gh pr diff`. Status is A, D, R or M."""
    files = []
    for line in diff_text.splitlines():
        m = DIFF_HEADER.match(line)
        if m:
            files.append(["M", m.group(2)])
        elif files and line.startswith("new file mode"):
            files[-1][0] = "A"
        elif files and line.startswith("deleted file mode"):
            files[-1][0] = "D"
        elif files and line.startswith("rename from"):
            files[-1][0] = "R"
    return [tuple(f) for f in files]


def added_lines(diff_text):
    """[(path, new line number, text)] for every added line of a diff."""
    added, path, new_no, in_hunk = [], None, 0, False
    for line in diff_text.splitlines():
        m = DIFF_HEADER.match(line)
        if m:
            path, in_hunk = m.group(2), False
            continue
        h = HUNK_HEADER.match(line)
        if h:
            new_no, in_hunk = int(h.group(1)) - 1, True
            continue
        if not in_hunk:
            continue
        if line.startswith("+"):
            new_no += 1
            added.append((path, new_no, line[1:]))
        elif line.startswith(" ") or line == "":
            new_no += 1  # context line: on the new side, not added
        # "-" lines are gone from the new file; "\ No newline" moves nothing.
    return added


def tracker_entries(files):
    """Lines for the docs/work/ files a PR touches, with a flag on every edit
    or delete of an entry this branch did not create."""
    lines, flagged = [], 0
    for status, path in sorted(files, key=lambda f: f[1]):
        if not path.startswith(WORK_PREFIX):
            continue
        parts = path.split("/")
        folder = parts[2] if len(parts) > 3 else ""
        entry = ENTRY_FOLDERS.get(folder)
        if entry is None:
            lines.append(f"  {status}  {path}")
            continue
        if status == "A":
            lines.append(f"  added   {path}")
        elif status == "D":
            flagged += 1
            lines.append(f"  deleted {path}  FLAG: {entry} this branch did not "
                         "create; fine only for the item this PR finishes")
        else:
            flagged += 1
            lines.append(f"  edited  {path}  FLAG: edits {entry} this branch did "
                         "not create")
    if not lines:
        lines.append("  no files under docs/work/")
    return lines, flagged


def name_pattern(path):
    """(label, regex) for the specs to search. A component or module is its
    stem as a whole word. A SvelteKit route file (+page.svelte) is its URL
    segment, `/table/`, since specs visit routes by URL."""
    p = pathlib.PurePosixPath(path)
    stem = p.name.split(".")[0]
    if not stem.startswith("+"):
        return stem, re.compile(r"(?<!\w)" + re.escape(stem) + r"(?!\w)")
    folder = p.parent
    while folder.name.startswith("["):
        folder = folder.parent
    label = f"/{folder.name}/"
    return label, re.compile(re.escape(label))


def e2e_targets(files):
    """[(path, label, regex)] for each changed, not-deleted .svelte or .ts under
    frontend/src. Unit-test files are skipped: specs never run them."""
    targets, skipped = [], 0
    for status, path in files:
        if status == "D" or not path.startswith(SRC_PREFIX):
            continue
        if path.endswith(".test.ts"):
            skipped += 1
        elif path.endswith((".svelte", ".ts")):
            label, pattern = name_pattern(path)
            targets.append((path, label, pattern))
    return sorted(targets, key=lambda t: t[0]), skipped


def specs_mentioning(pattern, specs):
    """Spec paths whose text matches the regex."""
    return sorted(path for path, text in specs.items() if pattern.search(text))


def ci_state(checks):
    """'pass', 'pending' or 'fail' for a list of gh checks (by bucket)."""
    buckets = {c.get("bucket") for c in checks}
    if buckets & {"fail", "cancel"}:
        return "fail"
    if "pending" in buckets:
        return "pending"
    return "pass"


def public_hits(data):
    """[(term, where, text)] for each public-repo term in the added diff lines,
    the PR body and the commit messages."""
    hits = []

    def scan(where, text):
        for term, pattern in PUBLIC_TERMS:
            if pattern.search(text):
                hits.append((term, where, text))

    for path, line_no, text in added_lines(data["diff"]):
        scan(f"{path}:{line_no}", text)
    for line_no, text in enumerate((data.get("body") or "").splitlines(), 1):
        scan(f"PR body:{line_no}", text)
    for commit in data.get("commits", []):
        message = commit.get("headline", "") + "\n" + (commit.get("body") or "")
        for line_no, text in enumerate(message.splitlines(), 1):
            scan(f"commit {commit['oid'][:7]}:{line_no}", text)
    return hits


# ---------- gathering: GitHub and git ----------

def sh(args):
    """Runs a command in the repo. Its stderr is kept apart, so gh's hint lines
    never reach the report."""
    return subprocess.run(args, cwd=REPO, capture_output=True, text=True)


def gather(number):
    view = sh(["gh", "pr", "view", str(number), "--json", VIEW_FIELDS])
    if view.returncode:
        raise PrecheckError(f"gh pr view {number}: {view.stderr.strip()}")
    pr = json.loads(view.stdout)

    data = {
        "number": pr["number"], "title": pr["title"], "state": pr["state"],
        "head": pr["headRefName"], "head_oid": pr["headRefOid"],
        "base": pr["baseRefName"], "body": pr.get("body") or "",
        "commits": [{"oid": c["oid"], "headline": c["messageHeadline"],
                     "body": c.get("messageBody") or ""} for c in pr["commits"]],
        "errors": {},
    }

    diff = sh(["gh", "pr", "diff", str(number)])
    if diff.returncode:
        raise PrecheckError(f"gh pr diff {number}: {diff.stderr.strip()}")
    data["diff"] = diff.stdout

    checks = sh(["gh", "pr", "checks", str(number), "--json", CHECK_FIELDS])
    if checks.returncode in (0, PENDING_EXIT) and checks.stdout.strip():
        data["checks"] = json.loads(checks.stdout)
    elif "no checks" in (checks.stdout + checks.stderr).lower():
        data["checks"] = []
    else:
        data["checks"] = []
        data["errors"]["ci"] = (checks.stderr.strip() or "gh pr checks failed")

    fetch = sh(["git", "fetch", "-q", "origin"])
    if fetch.returncode:
        data["errors"]["fetch"] = fetch.stderr.strip() or "git fetch failed"
    if sh(["git", "cat-file", "-e", data["head_oid"] + "^{commit}"]).returncode:
        # A merged PR's branch is often deleted; its head is still on the PR ref.
        sh(["git", "fetch", "-q", "origin", f"refs/pull/{number}/head"])
    behind = sh(["git", "rev-list", "--count", f"{data['head_oid']}..origin/main"])
    if behind.returncode:
        data["errors"]["behind"] = behind.stderr.strip() or "rev-list failed"
        data["behind"] = None
    else:
        data["behind"] = int(behind.stdout)

    data["specs"] = {
        str(path.relative_to(REPO)): path.read_text(encoding="utf-8")
        for path in sorted((REPO / E2E_DIR).glob("*.spec.ts"))
    }
    return data


def load_fixture(path):
    data = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    data.setdefault("errors", {})
    data.setdefault("specs", {})
    data.setdefault("commits", [])
    data.setdefault("body", "")
    return data


# ---------- rendering ----------

def clip(text):
    text = text.strip()
    return text if len(text) <= SHOW_CHARS else text[:SHOW_CHARS - 1] + "…"


def render(data):
    """(lines, failed). `failed` is True only for a personal path in the PR."""
    lines = [
        f"PR #{data['number']}: {data['title']}",
        f"  state {data['state']}; {data['head']} ({data['head_oid'][:7]}) into {data['base']}",
        "",
    ]
    failed = False

    lines.append("== 1. CI ==")
    if "ci" in data["errors"]:
        lines.append(f"  could not read checks: {data['errors']['ci']}")
    elif not data["checks"]:
        lines.append("  no checks reported")
    else:
        state = ci_state(data["checks"])
        passed = sum(c.get("bucket") == "pass" for c in data["checks"])
        total = len(data["checks"])
        if state == "pending":
            lines.append(f"  pending: {passed} of {total} passed; checks still running "
                         "(not an error; rerun later)")
        else:
            lines.append(f"  {state}: {passed} of {total} passed")
        for check in data["checks"]:
            if check.get("bucket") != "pass":
                lines.append(f"    {check.get('bucket', '?'):<8} {check['name']}  {check.get('link', '')}")
    lines.append("")

    lines.append("== 2. Up to date ==")
    if "fetch" in data["errors"]:
        lines.append(f"  fetch failed, comparing local refs: {data['errors']['fetch']}")
    if "behind" in data["errors"] or data.get("behind") is None:
        lines.append(f"  could not count: {data['errors'].get('behind', 'no count')}")
    elif data["behind"] == 0:
        lines.append(f"  up to date: no origin/main commits missing from {data['head']}")
    else:
        lines.append(f"  {data['behind']} origin/main commit(s) missing from {data['head']}: "
                     "the session rebases and re-runs its checks first")
    if data["state"] == "MERGED":
        lines.append("  already merged: the count is against main as it is now")
    lines.append("")

    lines.append("== 3. Public repo ==")
    hits = public_hits(data)
    if not hits:
        lines.append("  no hits for personal path, _RULES, DESIGN_PRINCIPLES or adr/")
    for term, where, text in hits:
        if term == "personal path":
            failed = True
        lines.append(f"  [{term}] {where}: {clip(text)}")
    if failed:
        lines.append("  FAIL: a personal path is in the PR; remove it before it is published")
    lines.append("")

    lines.append("== 4. Tracker (docs/work/) ==")
    tracker_lines, flagged = tracker_entries(diff_files(data["diff"]))
    lines.extend(tracker_lines)
    lines.append(f"  {flagged} flagged" if flagged else "  nothing flagged")
    lines.append("")

    lines.append("== 5. E2e coverage (changed frontend/src .svelte and .ts) ==")
    targets, skipped = e2e_targets(diff_files(data["diff"]))
    if not targets:
        lines.append("  no changed component or module under frontend/src")
    unnamed = []
    for path, label, pattern in targets:
        names = [pathlib.PurePosixPath(n).name for n in specs_mentioning(pattern, data["specs"])]
        if not names:
            unnamed.append(path)
            continue
        shown = ", ".join(names[:MAX_SPECS_SHOWN])
        more = f" (+{len(names) - MAX_SPECS_SHOWN} more)" if len(names) > MAX_SPECS_SHOWN else ""
        lines.append(f"  {path}: {label} in {shown}{more}")
    if unnamed:
        lines.append(f"  NONE: {len(unnamed)} file(s) no spec names; check the Evidence by hand:")
        lines.extend(f"    {path}" for path in unnamed)
    if skipped:
        lines.append(f"  ({skipped} unit-test file(s) skipped)")
    return lines, failed


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="The mechanical pre-checks of review-pr section 2 for one PR.")
    parser.add_argument("number", type=int, help="the pull request number")
    parser.add_argument("--fixture", type=pathlib.Path,
                        help="a saved PR (JSON) to report on, instead of GitHub and git")
    args = parser.parse_args(argv)
    try:
        data = load_fixture(args.fixture) if args.fixture else gather(args.number)
    except PrecheckError as err:
        print(f"pr-precheck: {err}", file=sys.stderr)
        return 2
    lines, failed = render(data)
    print("\n".join(lines))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
