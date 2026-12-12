#!/usr/bin/env python3
"""Download the screenshots in a PR's body, so a reviewer can open each one.

    python3 scripts/pr_shots.py <pr> [<dir>]      (make pr-shots N=<pr> [DIR=<dir>])

Finds every https://github.com/user-attachments/assets/<id> address in the PR
body, in order and once each, and downloads them into a new directory (a fresh
temporary one unless <dir> is given; a <dir> that already holds anything is
refused, and nothing is deleted but its own partial download when one fails). Each file is `NN-<alt text>.<ext>`. One
line per image: path, alt text, size, and `= same bytes as ...` when two are
byte-identical (a "before" and an "after" that are the same picture is a bug in
the PR, and it is invisible until someone opens both).

These uploads are private to the repository, so the download sends the token
from `gh auth token`. It goes to curl on its standard input, not its command
line (so `ps` never shows it), and curl drops it when GitHub redirects to the
signed copy on another host. Exits non-zero if a download fails or returns
something that is not an image (usually an HTML sign-in page).

The parts that need no network (finding, naming, spotting duplicates) are
tested by test_pr_shots.py.
"""

import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import tempfile

ASSET = re.compile(r"https://github\.com/user-attachments/assets/[0-9A-Za-z-]+")
MD_IMAGE = re.compile(r"!\[([^\]]*)\]\((" + ASSET.pattern + r")\)")
IMG_TAG = re.compile(r"<img\b[^>]*>", re.IGNORECASE)
ATTR = r"""\b%s\s*=\s*(?:"([^"]*)"|'([^']*)')"""
SLUG_MAX = 50
EXT_BY_TYPE = {
    "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif",
    "image/webp": "webp", "image/svg+xml": "svg",
    "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
}


class ShotsError(Exception):
    """Something is wrong; the message says what."""


def find_images(body):
    """[(url, alt)] for each distinct upload URL in `body`, in order of first appearance.
    The alt text comes from a markdown image or an <img> tag naming that URL; ''
    if the URL only appears bare."""
    alts = {}
    for m in MD_IMAGE.finditer(body):
        alts.setdefault(m.group(2), m.group(1).strip())
    for tag in IMG_TAG.finditer(body):
        src = re.search(ATTR % "src", tag.group(0), re.IGNORECASE)
        alt = re.search(ATTR % "alt", tag.group(0), re.IGNORECASE)
        url = ASSET.search((src.group(1) or src.group(2)) if src else "")
        if url and alt:
            alts.setdefault(url.group(0), (alt.group(1) or alt.group(2) or "").strip())
    found = []
    for m in ASSET.finditer(body):
        if all(m.group(0) != url for url, _ in found):
            found.append((m.group(0), alts.get(m.group(0), "")))
    return found


def slug(alt):
    """A short file-name piece from alt text: lower case, words joined by '-'."""
    text = re.sub(r"[^a-z0-9]+", "-", alt.lower()).strip("-")[:SLUG_MAX].strip("-")
    return text or "image"


def file_name(index, alt, ext):
    """`01-picker-before.png` for the first image (index 0)."""
    return f"{index + 1:02d}-{slug(alt)}.{ext}"


def sniff(head):
    """The extension for the first bytes of a file, or None if they are not an image or video."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    if head[4:8] == b"ftyp":
        return "mov" if head[8:12] == b"qt  " else "mp4"
    if head[:4] == b"\x1aE\xdf\xa3":
        return "webm"
    return None


def looks_like_html(head):
    start = head.lstrip()[:15].lower()
    return start.startswith((b"<!doctype", b"<html", b"<head", b"<?xml", b"<body"))


def extension(content_type, head):
    """The extension for a download, or raises ShotsError if it is HTML or unrecognised.
    The bytes decide first (a content type can be generic, like application/octet-stream)."""
    if looks_like_html(head) or (content_type or "").lower().startswith("text/html"):
        raise ShotsError("it returned an HTML page, not an image (an expired or wrong token?)")
    found = sniff(head)
    if found:
        return found
    kind = (content_type or "").split(";")[0].strip().lower()
    if kind in EXT_BY_TYPE:
        return EXT_BY_TYPE[kind]
    raise ShotsError(f"it is not an image or video (content type {kind or 'unknown'})")


def same_as(digests):
    """For each digest, the index of the first earlier one equal to it, else None."""
    first = {}
    out = []
    for n, digest in enumerate(digests):
        out.append(first.get(digest))
        first.setdefault(digest, n)
    return out


def describe(path, alt, size, twin):
    line = f"{path}  {alt or '(no alt text)'}  {size} bytes"
    return f"{line}  = same bytes as {twin}" if twin else line


def gh_output(args, what):
    try:
        proc = subprocess.run(["gh", *args], capture_output=True, text=True)
    except OSError as err:
        raise ShotsError(f"cannot run gh: {err.strerror or err}") from err
    if proc.returncode:
        raise ShotsError(f"{what} failed: {(proc.stderr or proc.stdout).strip() or 'no output'}")
    return proc.stdout


def read_body(number):
    text = gh_output(["pr", "view", str(number), "--json", "body"], f"gh pr view {number}")
    try:
        return json.loads(text).get("body") or ""
    except (ValueError, AttributeError) as err:
        raise ShotsError(f"gh pr view {number} did not print JSON: {err}") from err


def download(url, token, dest):
    """Fetch `url` to `dest` with curl; returns the content type. The token goes in on
    stdin as a curl config line, so it is never in a command line."""
    config = f'header = "Authorization: token {token}"\n'
    try:
        proc = subprocess.run(
            ["curl", "-sSL", "--fail", "--max-time", "120", "-K", "-", "-o", str(dest),
             "-w", "%{content_type}", url],
            input=config, capture_output=True, text=True)
    except OSError as err:
        raise ShotsError(f"cannot run curl: {err.strerror or err}") from err
    if proc.returncode:
        raise ShotsError(f"curl failed ({proc.returncode}): {proc.stderr.strip() or 'no output'}")
    return proc.stdout.strip()


def target_dir(given):
    """A directory that is new or empty. Nothing is deleted to make one."""
    if given is None:
        return pathlib.Path(tempfile.mkdtemp(prefix="pr-shots-"))
    path = pathlib.Path(given)
    if path.exists() and (not path.is_dir() or any(path.iterdir())):
        raise ShotsError(f"{path} already exists and is not empty; give a new directory")
    path.mkdir(parents=True, exist_ok=True)
    return path


def fetch_all(images, out, token):
    """Download each image into `out`; returns [(path, alt, size, sha256)]."""
    results = []
    for n, (url, alt) in enumerate(images):
        partial = out / f"{n + 1:02d}.part"
        try:
            content_type = download(url, token, partial)
            head = partial.read_bytes()[:16]
            ext = extension(content_type, head)
        except ShotsError as err:
            partial.unlink(missing_ok=True)
            raise ShotsError(f"image {n + 1} ({url}): {err}") from err
        path = out / file_name(n, alt, ext)
        partial.rename(path)
        data = path.read_bytes()
        results.append((path, alt, len(data), hashlib.sha256(data).hexdigest()))
    return results


def run(number, given_dir):
    images = find_images(read_body(number))
    if not images:
        raise ShotsError(f"PR #{number}'s body has no user-attachments images")
    token = gh_output(["auth", "token"], "gh auth token").strip()
    if not token:
        raise ShotsError("gh auth token printed nothing")
    out = target_dir(given_dir)
    results = fetch_all(images, out, token)
    twins = same_as([digest for *_, digest in results])
    for (path, alt, size, _), twin in zip(results, twins):  # noqa: B905
        print(describe(path, alt, size, results[twin][0].name if twin is not None else None))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Download the screenshots in a PR body, for review.")
    parser.add_argument("number", type=int, help="the pull request number")
    parser.add_argument("dir", nargs="?", help="a new or empty directory (default: a fresh temporary one)")
    args = parser.parse_args(argv)
    try:
        return run(args.number, args.dir)
    except ShotsError as err:
        print(f"pr_shots: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
