#!/usr/bin/env python3
"""The mechanical pre-checks of review-pr section 2, for one pull request.

    make pr-precheck N=<n>
    python3 docs/work/pr_precheck.py <n>
    python3 docs/work/pr_precheck.py <n> --fixture <saved.json>

The fixture form reads a PR saved as the JSON gather() builds, so the report
can be dry-run without GitHub or git (the tests use it).

Prints one labelled section per check, for the coordinator to read. Exit status:
  0  the report is clean, or has only things for the reviewer to judge;
  1  a personal absolute path appears in an added diff line, the PR body or a
     commit message: that is never fine to publish;
  2  the PR could not be read (gh or git failed or is missing, or printed
     something unexpected).
Pending CI is reported, never an error.
"""

import argparse
import datetime
import json
import pathlib
import re
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent.parent
E2E_DIR = pathlib.PurePosixPath("frontend/tests/e2e")
SRC_PREFIX = "frontend/src/"
WORK_PREFIX = "docs/work/"
# `later/` holds items for rare faults, and may not exist in a checkout yet.
ENTRY_FOLDERS = {"next": "an item", "later": "an item", "questions": "a question"}
ITEM_FOLDERS = ("next", "later")
VIEW_FIELDS = ("number,title,state,body,headRefName,headRefOid,baseRefName,commits,mergeCommit,"
               "comments")
# The line a reviewer's comment records, naming the commit an independent reader
# saw. Only a comment from the repository owner's account counts.
READ_LINE = re.compile(r"^[ \t]*Independent read:[ \t]*(?:`?(?P<sha>[0-9a-f]{7,40})(?![0-9a-zA-Z])`?"
                       r"|none needed[ \t]*\((?P<reason>.+)\))", re.MULTILINE)
CHECK_FIELDS = "name,bucket,link,startedAt"
CI_WORKFLOW = "ci.yml"
RUN_FIELDS = "databaseId,status,conclusion,createdAt,url"
# What GitHub writes on a job it ended at its `timeout-minutes`. The job's
# conclusion is "cancelled", the same as a run a newer push superseded.
TIMEOUT_MARKER = "exceeded the maximum execution time"
SHOW_CHARS = 160
MAX_SPECS_SHOWN = 4
# Basenames too common to find by name: a spec that mentions `plans` is about
# the API, not this module. They are listed for a hand check instead.
SLUG_STOP_WORDS = frozenset({"a", "an", "and", "at", "by", "for", "in", "is", "it", "of", "on", "or", "the", "to", "with"})
GENERIC_NAMES = frozenset({
    "api", "common", "config", "constants", "format", "helpers", "index",
    "lib", "models", "plans", "shared", "store", "stores", "types", "utils",
})

EXIT_OK, EXIT_PERSONAL, EXIT_UNREADABLE = 0, 1, 2

# The personal-path pattern is built from parts so this file never contains
# the text it searches for, and so its own PR does not trip the check.
PERSONAL_PATH = re.compile(re.escape("/" + "Users" + "/"))
# Each term is reported; only the personal path fails the run.
PUBLIC_TERMS = (
    ("personal path", PERSONAL_PATH),
    ("_RULES", re.compile(r"_RULES")),
    ("adr/", re.compile(r"(?<![\w.-])adr/")),
)

# GitHub's answer when a PR's diff is over 300 files (HTTP 406, PullRequest.diff too_large).
TOO_LARGE_MARKERS = ("too_large", "maximum number of files")

DIFF_HEADER = re.compile(r"^diff --git a/(.*) b/(.*)$")
HUNK_HEADER = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")


class PrecheckError(Exception):
    """The PR could not be read: gh or git failed, is missing, or printed something
    unexpected. Not a failed check; the report cannot be trusted, so none is printed."""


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


def item_moves(diff_text):
    """{new path: old path} for the items a PR moves between next/ and later/,
    whether git shows that as a rename or as a delete and an add."""
    def folder(path):
        parts = path.split("/")
        known = len(parts) == 4 and parts[:2] == ["docs", "work"] and parts[2] in ITEM_FOLDERS
        return parts[2] if known else None

    headers = [m for m in map(DIFF_HEADER.match, diff_text.splitlines()) if m]
    pairs = {m.group(2): m.group(1) for m in headers if m.group(1) != m.group(2)}
    files = diff_files(diff_text)
    deleted = {pathlib.PurePosixPath(p).name: p for s, p in files if s == "D" and folder(p)}
    pairs.update({p: deleted[pathlib.PurePosixPath(p).name] for s, p in files
                  if s == "A" and pathlib.PurePosixPath(p).name in deleted})
    return {new: old for new, old in pairs.items()
            if {folder(new), folder(old)} == set(ITEM_FOLDERS)}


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


def names_item(stem, text):
    """True when the PR body or commits name an item: every significant word of its
    slug appears in `text` as a word or word prefix. They name an item by its
    title ("Gate prepare-plan and refresh-assets"), not its slug."""
    words = [w for w in re.split(r"[-_]", stem) if w and w not in SLUG_STOP_WORDS]
    return bool(words) and all(
        re.search(r"(?<!\w)" + re.escape(w), text, re.IGNORECASE) for w in words)


FOR_OWNER_HEADING = re.compile(r"^##\s+for the owner\b.*$", re.IGNORECASE | re.MULTILINE)
NEXT_HEADING = re.compile(r"^##\s", re.MULTILINE)
QUESTION_PATH = re.compile(r"questions/([\w.-]+\.md)")
LINKED_FOLDERS = ("next", "later", "questions")


def for_owner_section(body):
    """The text under the body's "For the owner" heading, or None if it has none."""
    heading = FOR_OWNER_HEADING.search(body)
    if not heading:
        return None
    rest = body[heading.end():]
    after = NEXT_HEADING.search(rest)
    return (rest[:after.start()] if after else rest).strip()


def names_file(name, text):
    """True when `text` names the file `name` (`slug.md`), bare or in a path."""
    return re.search(r"(?<![\w.-])" + re.escape(name), text) is not None


def named_entries_lines(body, note, files, question_files):
    """(lines, flagged) for the tracker files the PR adds. The body's For the owner
    section names each new item (a finding the session didn't fix, or a build) and
    each new question (pr skill), and each question it names is on the branch or
    is one the PR deletes (an answered question, which a design PR names).

    `note` is the hand-over note of a PR opened before notes were retired: its text
    counts as the body's, so such a PR is judged the same with or without one.
    `files` are the PR's (status, path) pairs; `question_files` are the file names
    in docs/work/questions/ at the PR's head."""
    section = for_owner_section(body)
    lines, flagged = [], 0
    if section is None:
        flagged += 1
        lines.append('  FLAG: the body has no "For the owner" section; it names each '
                     "new item and question (pr skill)")
    text = "\n".join([section or "", note])
    added = sorted(path for status, path in files
                   if status == "A" and path.startswith(WORK_PREFIX)
                   and len(path.split("/")) == 4 and path.split("/")[2] in LINKED_FOLDERS)
    for path in added:
        name = pathlib.PurePosixPath(path).name
        if names_file(name, text):
            lines.append(f"  named   {path}")
        else:
            flagged += 1
            lines.append(f"  FLAG: {path} is new but For the owner does not name it")
    deleted = {pathlib.PurePosixPath(path).name for status, path in files
               if status == "D" and path.startswith(WORK_PREFIX + "questions/")}
    for name in dict.fromkeys(QUESTION_PATH.findall(text)):
        if name not in question_files and name not in deleted:
            flagged += 1
            lines.append(f"  FLAG: questions/{name} is named but is not in "
                         "docs/work/questions/ on the branch, and the PR does not delete it")
    if not lines:
        lines.append("  no new item or question files")
    return lines, flagged


def tracker_entries(files, finished_text, moves=None):
    """Lines for the docs/work/ files a PR touches. An edit to an entry is always
    flagged. A delete is flagged unless it is an item that the PR body or commit
    messages (`finished_text`) name: that is the item the PR finishes. An item
    in `moves` (item_moves) is one line, never a flag."""
    moves = moves or {}
    lines, flagged = [], 0
    for status, path in sorted(files, key=lambda f: f[1]):
        if not path.startswith(WORK_PREFIX) or path in moves.values():
            continue
        if path in moves:
            lines.append(f"  moved   {moves[path]} -> {path}")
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
            stem = pathlib.PurePosixPath(path).stem
            if entry == "an item" and names_item(stem, finished_text):
                lines.append(f"  deleted {path}  finished item (named by the body or commits)")
            else:
                flagged += 1
                lines.append(f"  deleted {path}  FLAG: {entry} this branch did not "
                             "create; check it is the item this PR finishes")
        else:
            flagged += 1
            lines.append(f"  edited  {path}  FLAG: edits {entry} this branch did "
                         "not create")
    if not lines:
        lines.append("  no files under docs/work/")
    return lines, flagged


def route_pattern(path):
    """(label, regex) for a SvelteKit route file: its static URL prefix, with
    (group) segments left out and dynamic [param] segments ending the prefix.
    A root route file matches a quoted '/' in a spec."""
    parts = pathlib.PurePosixPath(path).parent.parts
    after = parts[parts.index("routes") + 1:] if "routes" in parts else ()
    static = []
    for seg in after:
        if seg.startswith("("):
            continue
        if seg.startswith("["):
            break
        static.append(seg)
    if not static:
        return "/", re.compile(r"""['"`]/(?=[?#'"`])""")
    label = "/" + "/".join(static) + "/"
    return label, re.compile(re.escape(label))


def name_pattern(path):
    """(label, regex) for the specs to search, or (stem, None) for a name too
    generic to find by name. A component or module is its stem as a whole word."""
    stem = pathlib.PurePosixPath(path).name.split(".")[0]
    if stem.startswith("+"):
        return route_pattern(path)
    if stem in GENERIC_NAMES:
        return stem, None
    return stem, re.compile(r"(?<!\w)" + re.escape(stem) + r"(?!\w)")


def e2e_targets(files):
    """[(path, label, regex or None)] for each changed, not-deleted .svelte or .ts
    under frontend/src, and how many unit-test files were skipped (specs never
    run those)."""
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


def pending_minutes(checks, now):
    """Whole minutes the oldest pending check has run, or None if none has started
    (gh gives a queued check no time, or the year 1)."""
    started = []
    for check in checks:
        stamp = check.get("startedAt") or ""
        if check.get("bucket") == "pending" and stamp and not stamp.startswith("0001"):
            started.append(datetime.datetime.fromisoformat(stamp.replace("Z", "+00:00")))
    return int((now - min(started)).total_seconds() // 60) if started else None


def last_read(comments):
    """{"sha": ...} or {"reason": ...} from the newest `Independent read:` line in
    a comment by the repository's owner, or None."""
    for comment in sorted(comments, key=lambda c: c.get("createdAt") or "", reverse=True):
        if comment.get("authorAssociation") != "OWNER":
            continue
        found = list(READ_LINE.finditer(comment.get("body") or ""))
        if found:
            return {k: v for k, v in found[-1].groupdict().items() if v}
    return None


def own_changes(diff_text):
    """{path: its changed lines} for a PR's own diff. Hunk headers and context are
    left out, so a rebase that only moves the changes compares as the same."""
    changes, path, in_hunk = {}, None, False
    for line in diff_text.splitlines():
        m = DIFF_HEADER.match(line)
        if m:
            path, in_hunk = m.group(2), False
            changes[path] = []
        elif HUNK_HEADER.match(line):
            in_hunk = True
        elif in_hunk:
            if line.startswith(("+", "-")):
                changes[path].append(line)
        elif path and line.startswith(("new file", "deleted file", "rename from", "new mode")):
            changes[path].append(line)
        elif path and line.startswith("Binary files"):
            changes[path].append(line)
        elif path and line.startswith("index "):
            changes[path].append("blob " + line.split("..")[1].split()[0])
    # A blob id stands in only for a binary file: a text file's moves with main's.
    return {p: [x for x in lines if not x.startswith("blob ")
                or any(y.startswith("Binary files") for y in lines)]
            for p, lines in changes.items()}


def changed_since_read(read_diff, head_diff):
    """The files whose change differs between the two diffs, Markdown under docs/
    aside (skills, hooks and CLAUDE.md files do count)."""
    before, after = own_changes(read_diff), own_changes(head_diff)
    return sorted(p for p in before.keys() | after.keys()
                  if before.get(p) != after.get(p)
                  and not (p.startswith("docs/") and p.endswith(".md")))


def public_hits(data):
    """[(term, where, text, start, end)] for each public-repo term in the added
    diff lines, the PR body and the commit messages. start and end bound the
    match within text."""
    hits = []

    def scan(where, text):
        for term, pattern in PUBLIC_TERMS:
            match = pattern.search(text)
            if match:
                hits.append((term, where, text, match.start(), match.end()))

    for path, line_no, text in added_lines(data["diff"]):
        scan(f"{path}:{line_no}", text)
    for line_no, text in enumerate((data.get("body") or "").splitlines(), 1):
        scan(f"PR body:{line_no}", text)
    for commit in data.get("commits", []):
        message = commit.get("headline", "") + "\n" + (commit.get("body") or "")
        for line_no, text in enumerate(message.splitlines(), 1):
            scan(f"commit {commit['oid'][:7]}:{line_no}", text)
    return hits


def window(text, start, end):
    """SHOW_CHARS of a line, centred on the match [start, end), with an ellipsis
    on each side that was clipped."""
    if len(text) <= SHOW_CHARS:
        return text.strip()
    span = end - start
    begin = max(0, min(start - (SHOW_CHARS - span) // 2, len(text) - SHOW_CHARS))
    stop = min(len(text), begin + SHOW_CHARS)
    return ("…" if begin > 0 else "") + text[begin:stop].strip() + ("…" if stop < len(text) else "")


# ---------- gathering: GitHub and git ----------

def sh(args):
    """Runs a command in the repo. Its stderr is kept apart, so gh's hint lines
    never reach the report. A missing program is a PrecheckError, not a traceback."""
    try:
        return subprocess.run(args, cwd=REPO, capture_output=True, text=True)
    except OSError as err:
        raise PrecheckError(f"cannot run {args[0]}: {err.strerror or err}") from err


def run_ok(args, what):
    """The stdout of a command that must succeed."""
    proc = sh(args)
    if proc.returncode:
        raise PrecheckError(f"{what} failed: {(proc.stderr or proc.stdout).strip() or 'no output'}")
    return proc.stdout


def parse_json(text, what):
    try:
        return json.loads(text)
    except ValueError as err:
        raise PrecheckError(f"{what} did not print JSON: {err}") from err


def gather_checks(number):
    """The PR's CI checks. `gh pr checks --json` exits 0 while checks are pending,
    and may exit non-zero with the JSON still printed when a check fails, so the
    JSON decides; a PR with no checks at all is the only other answer."""
    proc = sh(["gh", "pr", "checks", str(number), "--json", CHECK_FIELDS])
    if proc.stdout.strip().startswith("["):
        return parse_json(proc.stdout, "gh pr checks")
    if "no checks" in (proc.stdout + proc.stderr).lower():
        return []
    raise PrecheckError(f"gh pr checks {number} failed: {proc.stderr.strip() or 'no output'}")


def run_timed_out(run_id):
    """True when GitHub ended one of the run's jobs at its time limit."""
    what = f"gh api for CI run {run_id}"
    jobs = parse_json(run_ok(["gh", "api", f"repos/{{owner}}/{{repo}}/actions/runs/{run_id}/jobs"],
                             what), what)
    for job in jobs.get("jobs", []):
        if job.get("conclusion") not in ("cancelled", "timed_out"):
            continue
        notes = parse_json(run_ok(
            ["gh", "api", f"repos/{{owner}}/{{repo}}/check-runs/{job['id']}/annotations"], what), what)
        if any(TIMEOUT_MARKER in (n.get("message") or "") for n in notes):
            return True
    return False


def ci_history(branch):
    """What the branch's earlier CI runs say: how many have ended, has any passed,
    and did the newest one that ran to a result time out? A run a newer push
    cancelled has no result, so the look goes further back; it still counts as
    one that ended without passing (#534's hung runs were mostly ended that way)."""
    runs = parse_json(run_ok(["gh", "run", "list", "--branch", branch, "--workflow", CI_WORKFLOW,
                              "--limit", "50", "--json", RUN_FIELDS], "gh run list"), "gh run list")
    done = sorted((r for r in runs if r["status"] == "completed"),
                  key=lambda r: r["createdAt"], reverse=True)
    history = {"ended": len(done), "passed": any(r["conclusion"] == "success" for r in done),
               "timed_out": None}
    for run in done[:10]:
        timed_out = run["conclusion"] != "success" and run_timed_out(run["databaseId"])
        if timed_out or run["conclusion"] in ("success", "failure"):
            history["timed_out"] = run["url"] if timed_out else None
            break
    return history


def behind_count(head_oid):
    text = run_ok(["git", "rev-list", "--count", f"{head_oid}..origin/main"], "git rev-list")
    try:
        return int(text)
    except ValueError as err:
        raise PrecheckError(f"git rev-list printed {text.strip()!r}, not a count") from err


def base_behind_count(base, head_oid):
    """Commits in origin/<base> that the head lacks, for a PR stacked on another
    branch; None when the base branch no longer exists on GitHub. Asked of the
    remote itself: a fetch without --prune keeps a deleted branch's old ref, and
    counting against that would compare with a base that's gone."""
    if sh(["git", "ls-remote", "--exit-code", "--heads", "origin", base]).returncode == 2:
        return None
    if sh(["git", "rev-parse", "--verify", "-q", f"refs/remotes/origin/{base}"]).returncode:
        return None
    text = run_ok(["git", "rev-list", "--count", f"{head_oid}..origin/{base}"], "git rev-list")
    try:
        return int(text)
    except ValueError as err:
        raise PrecheckError(f"git rev-list printed {text.strip()!r}, not a count") from err


def open_prs_from(branch):
    """[{number, baseRefName}] for the open PRs whose head is `branch`."""
    return parse_json(run_ok(["gh", "pr", "list", "--state", "open", "--head", branch,
                              "--json", "number,baseRefName"], "gh pr list"), "gh pr list")


def head_specs(head_oid):
    """The e2e specs as they are at the PR's head, so a spec the PR adds counts."""
    listing = run_ok(["git", "ls-tree", "-r", "--name-only", head_oid, "--", str(E2E_DIR)],
                     "git ls-tree")
    specs = {}
    for path in listing.splitlines():
        p = pathlib.PurePosixPath(path)
        if p.parent == E2E_DIR and p.name.endswith(".spec.ts"):
            specs[path] = run_ok(["git", "show", f"{head_oid}:{path}"], f"git show {path}")
    return specs


def head_note(head_branch, head_oid):
    """The branch's hand-over note at the PR's head, or '' if it has none. Notes are
    retired (the PR body is the record); a PR opened before that may carry one."""
    path = f"docs/work/notes/{head_branch.split('/')[-1]}.md"
    if not run_ok(["git", "ls-tree", "--name-only", head_oid, "--", path], "git ls-tree").strip():
        return ""
    return run_ok(["git", "show", f"{head_oid}:{path}"], f"git show {path}")


def head_questions(head_oid):
    """The file names in docs/work/questions/ at the PR's head."""
    listing = run_ok(["git", "ls-tree", "--name-only", head_oid, "--", "docs/work/questions/"],
                     "git ls-tree")
    return [pathlib.PurePosixPath(p).name for p in listing.splitlines()]


def local_diff(spec):
    return run_ok(["git", "diff", "-M", "--no-color", "--no-ext-diff",
                   "--src-prefix=a/", "--dst-prefix=b/", spec], f"git diff {spec}")


def base_ref(data):
    """(ref, label) of what the PR's own diff is taken against."""
    if data["state"] != "MERGED":
        return f"origin/{data['base']}", f"origin/{data['base']}"
    # The base now holds the head, so the three-dot form against it would be
    # empty: diff from the merge commit's first parent, the base before the merge.
    merge = data.get("merge_oid")
    if not merge:
        raise PrecheckError(f"PR #{data['number']} is merged but has no merge commit to diff from")
    return f"{merge}^1", f"{merge[:7]}^1"


def fetch_commit(sha):
    """True once `sha` is here. A commit a force push left behind is on no branch,
    and GitHub only serves it by its full id."""
    present = ["git", "cat-file", "-e", sha + "^{commit}"]
    if sh(present).returncode == 0:
        return True
    full = sh(["gh", "api", f"repos/{{owner}}/{{repo}}/commits/{sha}", "--jq", ".sha"])
    if full.returncode == 0:
        sh(["git", "fetch", "-q", "origin", full.stdout.strip()])
    return sh(present).returncode == 0


def gather_read(data):
    """The last independent read; for one naming a commit, the PR's own diff as it
    was there and as it is at the head."""
    read = last_read(data["comments"])
    if not read or "sha" not in read:
        return read
    if not fetch_commit(read["sha"]):
        return dict(read, error="that commit cannot be fetched")
    base, _ = base_ref(data)
    if sh(["git", "rev-parse", "--verify", "-q", base]).returncode:
        return dict(read, error=f"{base} does not exist")
    return dict(read, diff=local_diff(f"{base}...{read['sha']}"),
                head_diff=local_diff(f"{base}...{data['head_oid']}"))


def pr_diff(data):
    """(diff text, note) for the PR. `gh pr diff` is the normal path. GitHub's diff
    API refuses a diff of more than 300 files (HTTP 406, too_large); then the same
    range is read from git, which has the commits once the fetch has run. The note
    says so for the report, and is '' when gh gave the diff."""
    number = data["number"]
    proc = sh(["gh", "pr", "diff", str(number)])
    if proc.returncode == 0:
        return proc.stdout, ""
    if not any(marker in proc.stdout + proc.stderr for marker in TOO_LARGE_MARKERS):
        raise PrecheckError(f"gh pr diff {number} failed: "
                            f"{(proc.stderr or proc.stdout).strip() or 'no output'}")
    base, label = base_ref(data)
    diff = local_diff(f"{base}...{data['head_oid']}")
    note = (f"local diff: gh pr diff refused a diff of more than 300 files (GitHub's "
            f"limit); read from git as {label}...{data['head_oid'][:7]}")
    return diff, note


def gather(number):
    pr = parse_json(run_ok(["gh", "pr", "view", str(number), "--json", VIEW_FIELDS],
                           f"gh pr view {number}"), "gh pr view")
    try:
        data = {
            "number": pr["number"], "title": pr["title"], "state": pr["state"],
            "head": pr["headRefName"], "head_oid": pr["headRefOid"],
            "base": pr["baseRefName"], "body": pr.get("body") or "",
            "merge_oid": (pr.get("mergeCommit") or {}).get("oid"),
            "comments": [{"authorAssociation": c.get("authorAssociation"), "body": c.get("body"),
                          "createdAt": c.get("createdAt")} for c in pr.get("comments") or []],
            "commits": [{"oid": c["oid"], "headline": c["messageHeadline"],
                         "body": c.get("messageBody") or ""} for c in pr["commits"]],
        }
    except (KeyError, TypeError) as err:
        raise PrecheckError(f"gh pr view printed no {err} field") from err

    data["checks"] = gather_checks(number)
    run_ok(["git", "fetch", "-q", "origin"], "git fetch origin")
    if sh(["git", "cat-file", "-e", data["head_oid"] + "^{commit}"]).returncode:
        # A merged PR's branch is often deleted; its head is still on the PR ref.
        run_ok(["git", "fetch", "-q", "origin", f"refs/pull/{number}/head"],
               f"git fetch of PR #{number}'s head")
    # After the fetch: the git fallback needs the head commit.
    data["diff"], data["diff_note"] = pr_diff(data)
    data["behind"] = None if data["state"] == "MERGED" else behind_count(data["head_oid"])
    stacked = data["state"] != "MERGED" and data["base"] != "main"
    data["base_behind"] = base_behind_count(data["base"], data["head_oid"]) if stacked else 0
    data["base_gone"] = stacked and data["base_behind"] is None
    data["below"] = open_prs_from(data["base"]) if stacked else []
    if not data["checks"] or ci_state(data["checks"]) != "pass":
        data["ci_history"] = ci_history(data["head"])
    data["read"] = gather_read(data)
    data["specs"] = head_specs(data["head_oid"])
    data["note"] = head_note(data["head"], data["head_oid"])
    data["questions"] = head_questions(data["head_oid"])
    return data


def load_fixture(path):
    try:
        data = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as err:
        raise PrecheckError(f"cannot read fixture {path}: {err}") from err
    for key, default in (("specs", {}), ("commits", []), ("body", ""), ("note", ""),
                         ("diff_note", ""), ("questions", [])):
        data.setdefault(key, default)
    return data


# ---------- rendering ----------

def finished_text(data):
    """What the branch says about the work it finished: its body, commits and (on a
    PR opened before notes were retired) its hand-over note."""
    messages = [data.get("body", ""), data.get("note", "")]
    messages += [c.get("headline", "") + "\n" + (c.get("body") or "") for c in data["commits"]]
    return "\n".join(messages)


def render(data):
    """(lines, failed). `failed` is True only for a personal path in the PR."""
    lines = [
        f"PR #{data['number']}: {data['title']}",
        f"  state {data['state']}; {data['head']} ({data['head_oid'][:7]}) into {data['base']}",
    ]
    if data.get("diff_note"):
        lines.append(f"  {data['diff_note']}")
    lines.append("")
    failed = False

    lines.append("== 1. CI ==")
    if not data["checks"]:
        lines.append("  none: no CI run on this head commit. GitHub sometimes drops a push "
                     "event; if it's still none a few minutes after the push, the session "
                     "pushes again (an empty commit works). Don't mark it ready without a run.")
    else:
        state = ci_state(data["checks"])
        passed = sum(c.get("bucket") == "pass" for c in data["checks"])
        total = len(data["checks"])
        if state == "pending":
            now = datetime.datetime.fromisoformat(data["now"]) if data.get("now") \
                else datetime.datetime.now(datetime.timezone.utc)
            minutes = pending_minutes(data["checks"], now)
            running = "still running" if minutes is None else f"running for {minutes} min"
            lines.append(f"  pending: {passed} of {total} passed; checks {running} "
                         "(not an error; rerun later)")
        else:
            lines.append(f"  {state}: {passed} of {total} passed")
        for check in data["checks"]:
            if check.get("bucket") != "pass":
                lines.append(f"    {check.get('bucket', '?'):<8} {check['name']}  {check.get('link', '')}")
    history = data.get("ci_history")
    if history and history["ended"] and not history["passed"]:
        lines.append(f"  FLAG: no CI run on this branch has ever passed ({history['ended']} ended)")
    if history and history["timed_out"]:
        lines.append(f"  FLAG: the branch's last CI result was a timeout: {history['timed_out']}")
    lines.append("")

    lines.append("== 2. Up to date ==")
    if data["state"] == "MERGED":
        lines.append("  merged: skipped; nothing left to rebase")
    elif data["behind"] == 0:
        lines.append(f"  up to date: no origin/main commits missing from {data['head']}")
    else:
        lines.append(f"  {data['behind']} origin/main commit(s) missing from {data['head']}: "
                     "the session rebases and re-runs its checks first")
    if data["state"] != "MERGED" and data["base"] != "main":
        base = data["base"]
        if data.get("base_gone"):
            lines.append(f"  origin/{base} does not exist (the base branch is gone): "
                         "retarget the PR, then check it again")
        elif data.get("base_behind"):
            lines.append(f"  {data['base_behind']} origin/{base} commit(s) missing from "
                         f"{data['head']}: the PR it's stacked on has moved; the session "
                         "rebases onto it (git rebase --onto) and re-runs its checks")
        else:
            lines.append(f"  up to date: no origin/{base} commits missing from {data['head']}")
        for below in data.get("below", []):
            if below["baseRefName"] != "main":
                lines.append(f"  WARNING: stacked more than two deep: #{below['number']} under it "
                             f"goes into {below['baseRefName']}, not main")
    lines.append("")

    lines.append("== 3. Public repo ==")
    hits = public_hits(data)
    if not hits:
        lines.append("  no hits for personal path, _RULES or adr/")
    for term, where, text, start, end in hits:
        if term == "personal path":
            failed = True
        lines.append(f"  [{term}] {where}: {window(text, start, end)}")
    if failed:
        lines.append("  FAIL: a personal path is in the PR; remove it before it is published")
    lines.append("")

    lines.append("== 4. Tracker (docs/work/) ==")
    moves = item_moves(data["diff"])
    tracker_lines, flagged = tracker_entries(diff_files(data["diff"]), finished_text(data), moves)
    lines.extend(tracker_lines)
    lines.append(f"  {flagged} flagged" if flagged else "  nothing flagged")
    lines.append("")

    lines.append("== 5. E2e coverage (changed frontend/src .svelte and .ts) ==")
    targets, skipped = e2e_targets(diff_files(data["diff"]))
    if not targets:
        lines.append("  no changed component or module under frontend/src")
    generic, unnamed = [], []
    for path, label, pattern in targets:
        if pattern is None:
            generic.append(path)
            continue
        names = [pathlib.PurePosixPath(n).name for n in specs_mentioning(pattern, data["specs"])]
        if not names:
            unnamed.append(path)
            continue
        shown = ", ".join(names[:MAX_SPECS_SHOWN])
        more = f" (+{len(names) - MAX_SPECS_SHOWN} more)" if len(names) > MAX_SPECS_SHOWN else ""
        lines.append(f"  {path}: {label} in {shown}{more}")
    if generic:
        lines.append(f"  too generic to match by name, checked by hand ({len(generic)}):")
        lines.extend(f"    {path}" for path in generic)
    if unnamed:
        lines.append(f"  NONE: no spec names these, checked by hand ({len(unnamed)}):")
        lines.extend(f"    {path}" for path in unnamed)
    if skipped:
        lines.append(f"  ({skipped} unit-test file(s) skipped)")
    lines.append("")

    lines.append("== 6. New items and questions (the body's For the owner) ==")
    question_lines, question_flags = named_entries_lines(
        data.get("body", ""), data.get("note", ""),
        [f for f in diff_files(data["diff"]) if f[1] not in moves],  # a moved item isn't new
        data.get("questions", []))
    lines.extend(question_lines)
    if question_flags:
        lines.append(f"  {question_flags} flagged")
    lines.append("")

    lines.append("== 7. Last independent read ==")
    lines.extend(read_lines(data))
    return lines, failed


def read_lines(data):
    """Section 7. A fixture may give the comments and the two diffs in `read`'s place."""
    read = data.get("read") or last_read(data.get("comments", []))
    if not read:
        return ["  none recorded"]
    if "reason" in read:
        return [f"  none needed ({read['reason']})"]
    sha = read["sha"][:8]
    if read.get("error") or "diff" not in read:
        return [f"  FLAG: read at {sha}, but the change since cannot be compared: "
                f"{read.get('error', 'no diff')}"]
    changed = changed_since_read(read["diff"], read["head_diff"])
    if not changed:
        return [f"  read at {sha}; the PR's own change is the same at the head "
                "(docs/ Markdown aside)"]
    return [f"  FLAG: read at {sha}; {len(changed)} file(s) changed since:",
            *(f"    {path}" for path in changed)]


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
        return EXIT_UNREADABLE
    lines, failed = render(data)
    print("\n".join(lines))
    return EXIT_PERSONAL if failed else EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
