#!/usr/bin/env python3
"""Where the code is growing or getting harder to work in: `make health`.

A report for a person who then picks what, if anything, to refactor. It is not a
check: it is in neither `make check` nor `make check-fast`, and nothing it finds
changes its exit status. "30 days ago" is read from git history, so nothing is
stored. The coordinator looks about monthly (the `coordinate` skill), and
docs/work/health-look.md records each look.
"""

import collections
import datetime
import importlib.util
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

DAYS = 30
TOP_FILES = 10
TOP_COPIES = 6
TOP_FUNCTIONS = 8
RUN = 10  # Shortest run of identical lines that counts as a copy.
COMPLEXITY = 15  # A function above either limit is listed.
FUNCTION_LINES = 80

GENERATED = re.compile(r"Code generated .*DO NOT EDIT|GENERATED .*Do not edit", re.S)
FRONTEND_TEST = re.compile(
    r"\.(test|spec)\.ts$|\.d\.ts$|TestKit\.ts$|Fixture\.ts$|Probe\.svelte$"
    r"|/testing/|^frontend/src/routes/dev/styleguide/")
SHORT = "frontend/src/"


def git(root, *args):
    proc = subprocess.run(
        ["git", "-C", str(root), "-c", "core.quotePath=false", "-c", "diff.renameLimit=0", *args],
        capture_output=True, text=True, errors="replace")
    if proc.returncode not in (0, 1) or (proc.returncode == 1 and args[0] != "grep"):
        sys.exit(f"health: git {args[0]} failed: {proc.stderr.strip()}")
    return proc.stdout


def is_source(path):
    """Product code by its name; a generated file is told apart by its first lines."""
    if path.endswith(".go"):
        return not (path.endswith("_test.go") or "testdata/" in path)
    if path.endswith((".ts", ".svelte")):
        return path.startswith(SHORT) and not FRONTEND_TEST.search(path)
    return False


def product_files(root):
    """{path: text} for the product code in the working tree."""
    files = {}
    for path in git(root, "ls-files", "-z").split("\0"):
        if not is_source(path) or not (root / path).is_file():
            continue
        text = (root / path).read_text(encoding="utf-8", errors="replace")
        head = "\n".join(text.split("\n", 8)[:8])
        if not GENERATED.search(head) and "//go:build integration" not in head:
            files[path] = text
    return files


def line_count(text):
    return text.count("\n") + (1 if text and not text.endswith("\n") else 0)


# ── Growing files ────────────────────────────────────────────────────────────

def base_commit(root, since):
    """The last commit on this branch's main line before `since`, or "" if history
    doesn't reach that far (a shallow clone, or a young repository)."""
    return git(root, "rev-list", "-1", "--first-parent", f"--before=@{since}", "HEAD").strip()


def merged_prs(root, since):
    """{current path: PR numbers} from the merge commits since `since`, following
    renames back so a moved file keeps the PRs that touched it under its old name,
    and {current path: oldest name}."""
    log = git(root, "log", "--merges", f"--since-as-filter=@{since}", "--diff-merges=first-parent",
              "--name-status", "-M", "--format=%x01%s", "HEAD")
    prs, current, oldest = collections.defaultdict(set), {}, {}
    for block in log.split("\x01")[1:]:  # Newest first.
        subject, *changes = block.split("\n")
        number = re.match(r"Merge pull request #(\d+) ", subject)
        if not number:
            continue
        for change in filter(None, changes):
            status, *paths = change.split("\t")
            name = current.get(paths[-1], paths[-1])
            prs[name].add(int(number.group(1)))  # A set: once per PR, whatever its commits.
            if status.startswith("R"):
                current[paths[0]] = name
                oldest[name] = paths[0]
    return prs, oldest


def growth(root, files, since):
    """(rows, has_history): rows are (path, lines now, lines then, PRs), where lines
    then is None for a new file, and PRs None with no history."""
    base = base_commit(root, since)
    if not base:
        rows = [(path, line_count(text), None, None) for path, text in files.items()]
        return sorted(rows, key=lambda r: (-r[1], r[0])), False
    prs, oldest = merged_prs(root, since)
    renamed = {}
    for change in git(root, "diff", "--name-status", "-M", base).splitlines():
        status, *paths = change.split("\t")
        if status.startswith("R"):
            renamed[paths[1]] = paths[0]
    then_names = set(git(root, "ls-tree", "-r", "-z", "--name-only", base).split("\0"))
    rows = []
    for path, text in files.items():
        then = next((n for n in (renamed.get(path), oldest.get(path), path) if n in then_names), None)
        before = None if then is None else line_count(git(root, "show", f"{base}:{then}"))
        rows.append((path, line_count(text), before, len(prs.get(path, ()))))
    # A big file that many PRs touch comes first: every one of them paid for its size.
    return sorted(rows, key=lambda r: (-r[1] * r[3], -r[1], r[0])), True


# ── Copied frontend code ─────────────────────────────────────────────────────

COMMENT_OPENERS = (("/*", "*/"), ("{/*", "*/}"), ("<!--", "-->"))


def code_lines(text):
    """[(line number, stripped text)] without blank lines, imports or comments. A
    comment is only recognised at the start of a line, or as a trailing `//` after
    a space: reading strings and regexes to find the rest isn't worth it here."""
    lines, closer, in_import = [], "", False
    for number, line in enumerate(text.split("\n"), 1):
        line = line.strip()
        while True:
            if closer:
                _, found, line = line.partition(closer)
                if not found:
                    line = ""
                    break
                closer, line = "", line.strip()
            for opener, end in COMMENT_OPENERS:
                if line.startswith(opener):
                    closer, line = end, line[len(opener):]
                    break
            else:
                break
        cut = re.search(r"\s//", line)
        if cut and all(line[:cut.start()].count(q) % 2 == 0 for q in "'\"`"):
            line = line[:cut.start()].rstrip()
        if not line or line.startswith("//"):
            continue
        if in_import or re.match(r"import(\s|\{|\*|'|\")", line):
            in_import = not re.search(r"(;|['\"])$", line)
            continue
        lines.append((number, line))
    return lines


def copies(files):
    """(share, blocks): the share of code lines that sit in a repeated run of RUN or
    more, and the largest runs as (length, (path, line), (path, line))."""
    code = {path: code_lines(text) for path, text in sorted(files.items())}
    windows = collections.defaultdict(list)
    for path, lines in code.items():
        for i in range(len(lines) - RUN + 1):
            windows[tuple(text for _, text in lines[i:i + RUN])].append((path, i))
    covered, pairs = set(), []
    for places in windows.values():
        for n, (a, i) in enumerate(places):
            for b, j in places[n + 1:]:
                if a == b and j - i < RUN:
                    continue  # A run overlapping itself is one thing, not two.
                covered.update((a, i + k) for k in range(RUN))
                covered.update((b, j + k) for k in range(RUN))
                if i and j and code[a][i - 1][1] == code[b][j - 1][1]:
                    continue  # The same run, already measured from a line earlier.
                length = RUN
                while (i + length < len(code[a]) and j + length < len(code[b])
                       and (a != b or i + length < j)
                       and code[a][i + length][1] == code[b][j + length][1]):
                    length += 1
                pairs.append((length, a, i, b, j))
    blocks, shown = [], collections.defaultdict(set)
    for length, a, i, b, j in sorted(pairs, key=lambda p: (-p[0], p[1], p[2], p[3], p[4])):
        sides = [(a, set(range(i, i + length))), (b, set(range(j, j + length)))]
        if any(len(shown[path] & span) * 2 > length for path, span in sides):
            continue  # Mostly inside a run already listed (a third copy of it, say).
        for path, span in sides:
            shown[path] |= span
        blocks.append((length, (a, code[a][i][0]), (b, code[b][j][0])))
    total = sum(map(len, code.values()))
    return (len(covered) / total if total else 0.0), blocks


# ── Complicated frontend functions ───────────────────────────────────────────

# Run from frontend/ on stdin, so its imports resolve against node_modules there.
# Only these two rules, without eslint.config.js, its type-aware rules or the
# disable comments (an excused function is still a long one).
ESLINT_SCRIPT = """
import { ESLint } from 'eslint';
import svelte from 'eslint-plugin-svelte';
import ts from 'typescript-eslint';
const eslint = new ESLint({
  overrideConfigFile: true,
  allowInlineConfig: false,
  overrideConfig: [
    ...svelte.configs.base,
    { files: ['**/*.ts'], languageOptions: { parser: ts.parser } },
    { files: ['**/*.svelte', '**/*.svelte.ts'], languageOptions: { parserOptions: { parser: ts.parser } } },
    { files: ['**/*.ts', '**/*.svelte'], rules: {
      complexity: ['warn', COMPLEXITY],
      'max-lines-per-function': ['warn', { max: LINES, skipBlankLines: true, skipComments: true }],
    } },
  ],
});
console.log(JSON.stringify(await eslint.lintFiles(['src/**/*.{ts,svelte}'])));
"""
MEASURE = {"complexity": re.compile(r"complexity of (\d+)"),
           "max-lines-per-function": re.compile(r"too many lines \((\d+)\)")}


def error_line(stderr):
    """The line of node's crash output that says what went wrong: the output ends
    in Node's version, and starts with the source line that threw."""
    found = re.search(r"^\w*Error\b.*", stderr, re.M)
    return found.group(0) if found else stderr.strip() or "node failed"


def run_eslint(root):
    script = ESLINT_SCRIPT.replace("COMPLEXITY", str(COMPLEXITY)).replace("LINES", str(FUNCTION_LINES))
    proc = subprocess.run(["node", "--input-type=module"], input=script, cwd=root / "frontend",
                          capture_output=True, text=True, timeout=120)
    if proc.returncode:
        raise RuntimeError(error_line(proc.stderr))
    return json.loads(proc.stdout)


def functions(root, results, files):
    """(rows, unread): rows are (path, line, name, complexity or None, lines or None),
    furthest over a limit first; unread are product files ESLint couldn't parse."""
    found, unread = {}, []
    for result in results:
        path = pathlib.Path(result["filePath"]).resolve().relative_to(root.resolve()).as_posix()
        if path not in files:
            continue
        for message in result["messages"]:
            if message.get("fatal"):
                unread.append(path)
            pattern = MEASURE.get(message["ruleId"])
            if pattern:
                name = re.search(r"'(.+?)'", message["message"])
                row = found.setdefault((path, message["line"], message["column"]),
                                       [name.group(1) if name else "(unnamed)", None, None])
                row[1 if message["ruleId"] == "complexity" else 2] = int(
                    pattern.search(message["message"]).group(1))
    rows = [(path, line, *row) for (path, line, _), row in found.items()]
    rows.sort(key=lambda r: (-max((r[3] or 0) / COMPLEXITY, (r[4] or 0) / FUNCTION_LINES), r[0], r[1]))
    return rows, unread


# ── Exceptions to the linters ────────────────────────────────────────────────

DIRECTIVE = re.compile(r"(?://|/\*|<!--)\s*(nolint|eslint-disable(?:-next-line|-line)?)(?![\w-])(.*)")
RULE = re.compile(r"[@\w/-]+")


def rules_excused(line):
    """(linter, [rules]) for a directive on this line, or None. A comment that only
    talks about one ("eslint-disable comments say why") is not one."""
    match = DIRECTIVE.search(line)
    if not match:
        return None
    directive, rest = match.groups()
    if directive == "nolint":
        linter = "nolint"
        if rest.startswith(":"):
            rest = rest[1:].split()[0] if rest[1:].strip() else ""
        elif rest.strip() and not rest.strip().startswith("//"):
            return None
        else:
            rest = ""
    else:
        linter = "eslint"
        rest = re.split(r"--|\*/", rest)[0]
    rules = [r.strip() for r in rest.split(",") if r.strip()]
    if not all(RULE.fullmatch(r) for r in rules):
        return None
    return linter, rules or ["(all)"]


def exceptions(root, rev=None):
    """{(linter, rule): count} in the working tree, or at `rev`."""
    out = git(root, "grep", "-h", "-I", "-E", "nolint|eslint-disable", *([rev] if rev else []),
              "--", "*.go", "*.ts", "*.svelte", "*.js")
    counts = collections.Counter()
    for found in filter(None, map(rules_excused, out.splitlines())):
        counts.update((found[0], rule) for rule in found[1])
    return counts


# ── Recurring causes ─────────────────────────────────────────────────────────

def recurring_causes(root):
    """What `make tracker` marks, by its own code: (file, title, sightings)."""
    spec = importlib.util.spec_from_file_location("health_tracker", root / "docs/work/tracker.py")
    tracker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tracker)
    return [(rel, fields.get("title", rel), total) for rel, fields, total, _ in tracker.marked_causes()]


# ── The report ───────────────────────────────────────────────────────────────

def short(path):
    return path[len(SHORT):] if path.startswith(SHORT) else path


def growth_section(rows, has_history):
    out = ["GROWING FILES  (ordered by lines now × merged PRs that touched it)" if has_history else
           "GROWING FILES  (history doesn't reach 30 days back, a shallow clone? by lines only)",
           "  lines  30d ago  PRs  file"]
    for path, lines, before, prs in rows[:TOP_FILES]:
        then = "?" if not has_history else "new" if before is None else before
        out.append(f"  {lines:>5}  {then:>7}  {'?' if prs is None else prs:>3}  {short(path)}")
    return out


def copies_section(share, blocks):
    out = [f"COPIED FRONTEND CODE  {share:.1%} of lines are in a repeated run of {RUN}+"
           f"  (imports, comments, blanks left out)"]
    for length, (a, i), (b, j) in blocks[:TOP_COPIES]:
        other = f":{j}" if a == b else f"{short(b)}:{j}"
        out.append(f"  {length:>3} lines  {short(a)}:{i}  =  {other}")
    return out


def functions_section(rows, unread):
    complex_count = sum(1 for r in rows if r[3])
    long_count = sum(1 for r in rows if r[4])
    out = [f"COMPLICATED FRONTEND FUNCTIONS  {complex_count} over complexity {COMPLEXITY}, "
           f"{long_count} over {FUNCTION_LINES} lines; the furthest over:",
           "  complexity  lines  function"]
    for path, line, name, complexity, lines in rows[:TOP_FUNCTIONS]:
        out.append(f"  {complexity or '-':>10}  {lines or '-':>5}  {name}  {short(path)}:{line}")
    if unread:
        out.append(f"  not parsed, so not counted: {', '.join(map(short, unread))}")
    return out


def wrapped(label, parts, width=100):
    lines, line = [], f"  {label}:"
    for part in parts:
        if len(line) + len(part) + 2 > width:
            lines.append(line)
            line = "   "
        line += f" {part},"
    return lines + [line.rstrip(",")]


def exceptions_section(now, then):
    out = ["LINTER EXCEPTIONS  by rule, now (30 days ago)"]
    for linter in ("nolint", "eslint"):
        rules = sorted({r for kind, r in [*now, *(then or ())] if kind == linter},
                       key=lambda r: (-now[linter, r], r))
        total = sum(now[linter, r] for r in rules)
        before = "?" if then is None else sum(then[linter, r] for r in rules)
        parts = [f"{r} {now[linter, r]} ({'?' if then is None else then[linter, r]})" for r in rules]
        out += wrapped(f"{linter} {total} ({before})", parts or ["none"])
    return out


def causes_section(causes):
    out = ["RECURRING CAUSES  marked by `make tracker` at three sightings"]
    for rel, title, total in causes:
        out += [f"  {total}x  {title}", f"      docs/work/{rel}"]
    return out if causes else out + ["  none"]


def report(root, now, lint=run_eslint):
    since = int((now - datetime.timedelta(days=DAYS)).timestamp())
    files = product_files(root)
    base = base_commit(root, since)
    out = [f"Code health, {now.date()} against {DAYS} days before. A report, not a check.", ""]
    out += growth_section(*growth(root, files, since)) + [""]
    frontend = {p: t for p, t in files.items() if p.startswith(SHORT)}
    out += copies_section(*copies(frontend)) + [""]
    try:
        out += functions_section(*functions(root, lint(root), files))
    except Exception as error:  # The rest of the report is still worth reading.
        out.append(f"COMPLICATED FRONTEND FUNCTIONS  could not run ESLint: {error}")
    out.append("")
    out += exceptions_section(exceptions(root), exceptions(root, base) if base else None) + [""]
    out += causes_section(recurring_causes(root))
    return "\n".join(out)


def main():
    print(report(ROOT, datetime.datetime.now(datetime.timezone.utc)))


if __name__ == "__main__":
    main()
