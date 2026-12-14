#!/usr/bin/env python3
"""Check that docs/ stays findable: indexes complete, links live, files small.

    python3 scripts/check_docs.py        # make docs-check, part of make check-fast

Three rules, each written in the docs and, until this check, held by nothing:

1. **Every file is in its index.** Each folder in INDEXES has an index file
   with one line per file saying when to read it. A file missing from its
   index is a file no session finds: sessions reach these folders through the
   index, never by listing the folder.
2. **Every relative link resolves**, in every Markdown file under docs/: the
   file, and the heading if the link names one. Files here are split, moved
   and renamed often, and a dead link sends a session to nothing.
3. **No Markdown file under docs/ is over MAX_BYTES**, so each reads in one
   go. DECISIONS.md reached 371 KB one appended block at a time, with nothing
   to stop it, and a file too long to read whole is read in part.

The index lines stay hand-written, not generated, because their "when to read
it" wording needs judgement. Two PRs that each add a line in the same spot
conflict, and the fix is to keep both lines; this check is what makes a
hand-written index safe (CLAUDE.md, "Shared lists stay merge-safe").
"""

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"

# 25 KB, as `ls -lh` counts it.
MAX_BYTES = 25 * 1024

# Each indexed folder and the file that indexes it. A folder's own README
# where it has one; docs/style/ and its components/ are indexed from the style
# guide's last section, and the plan rulings from the rulings README.
INDEXES = {
    "docs/decisions": "docs/decisions/README.md",
    "docs/decisions/screen-anatomy": "docs/decisions/screen-anatomy/README.md",
    "docs/rulings": "docs/rulings/README.md",
    "docs/rulings/plans": "docs/rulings/README.md",
    "docs/design-principles": "docs/design-principles/README.md",
    "docs/style": "docs/STYLE_GUIDE.md",
    "docs/style/components": "docs/STYLE_GUIDE.md",
    "docs/development": "docs/DEVELOPMENT.md",
}

FENCE = re.compile(r"^\s*(```|~~~)")
INLINE_CODE = re.compile(r"`[^`]*`")
# [text](target) or ![alt](target); the target stops at whitespace or ")".
LINK = re.compile(r"!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
HEADING = re.compile(r"^#{1,6}\s+(.*?)\s*#*\s*$")


def prose_lines(text):
    """Yields (line number, line) outside fenced code, with inline code cut."""
    fenced = False
    for n, line in enumerate(text.splitlines(), 1):
        if FENCE.match(line):
            fenced = not fenced
            continue
        if not fenced:
            yield n, INLINE_CODE.sub("", line)


def links(path):
    """Yields (line number, target) for each link in a Markdown file."""
    for n, line in prose_lines(path.read_text(encoding="utf-8")):
        for m in LINK.finditer(line):
            yield n, m.group(1)


def is_external(target):
    return re.match(r"^[a-z][a-z0-9+.-]*:", target, re.I) is not None


def slug(heading):
    """GitHub's anchor for a heading: lower case, punctuation dropped, spaces
    to hyphens. Links keep only their words; `*` and backticks go. Underscores
    stay, as GitHub keeps them (`## make check_fast` is #make-check_fast), so
    a heading in _underscore emphasis_ isn't handled: none here uses it."""
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", heading)
    text = re.sub(r"[*`]", "", text).strip().lower()
    text = re.sub(r"[^\w\- ]", "", text)
    return text.replace(" ", "-")


def anchors(path):
    """Every anchor a Markdown file's headings give, with GitHub's -1, -2
    suffixes for repeats."""
    seen, out = {}, set()
    for _, line in prose_lines(path.read_text(encoding="utf-8")):
        m = HEADING.match(line)
        if not m:
            continue
        base = slug(m.group(1))
        count = seen.get(base, 0)
        seen[base] = count + 1
        out.add(base if count == 0 else f"{base}-{count}")
    return out


def check_link(source, target):
    """A problem with one link, or None. `source` is the file it's in."""
    if is_external(target):
        return None
    path_part, _, anchor = target.partition("#")
    dest = (source.parent / path_part).resolve() if path_part else source
    if not dest.exists():
        return f"links to {target}, which doesn't exist"
    if anchor and dest.suffix == ".md" and dest.is_file() and anchor not in anchors(dest):
        return f"links to {target}, but {dest.name} has no heading with that anchor"
    return None


def check(root=ROOT, indexes=None, max_bytes=MAX_BYTES):
    """Every problem in the docs tree under `root`, as one line each."""
    indexes = INDEXES if indexes is None else indexes
    problems = []
    docs = root / "docs"
    md_files = sorted(docs.rglob("*.md"))

    for path in md_files:
        size = path.stat().st_size
        if size > max_bytes:
            problems.append(
                f"{path.relative_to(root).as_posix()} is {size:,} bytes, over the "
                f"{max_bytes:,}-byte limit: split it so it reads in one go, one file "
                "per section, each with a line in the folder's index")
        for n, target in links(path):
            problem = check_link(path, target)
            if problem:
                problems.append(f"{path.relative_to(root).as_posix()}:{n}: {problem}")

    for folder, index in sorted(indexes.items()):
        folder_path, index_path = root / folder, root / index
        if not folder_path.is_dir():
            problems.append(f"{folder} is listed in INDEXES but doesn't exist")
            continue
        if not index_path.is_file():
            problems.append(f"{index}, the index of {folder}, doesn't exist")
            continue
        linked = {
            (index_path.parent / t.partition("#")[0]).resolve()
            for _, t in links(index_path)
            if not is_external(t) and t.partition("#")[0]
        }
        for path in sorted(folder_path.glob("*.md")):
            if path.resolve() == index_path.resolve() or path.resolve() in linked:
                continue
            problems.append(
                f"{path.relative_to(root).as_posix()} has no line in {index}: add one "
                "saying when to read it, beside the lines like it")
    return problems


def main():
    problems = check()
    for p in problems:
        print(f"docs-check: {p}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
