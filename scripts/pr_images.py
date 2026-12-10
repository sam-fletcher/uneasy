#!/usr/bin/env python3
"""Put screenshots into a PR body: upload, link each one to its full-size URL, tidy.

    python3 scripts/pr_images.py <pr> <body-file> <image>...

The body file holds placeholders, `![alt](./name.png)` (or, inside an HTML table,
`href="./name.png"` and `src="./name.png"`), one per image, with the images
beside it or given by path. The script:

  1. runs `gh pr edit <pr> --body-file ... --attach ...`, which uploads them;
  2. reads the body back from GitHub;
  3. rewrites every placeholder in place as a linked image,
     `[![alt](URL)](URL)`, where URL is the upload's own
     https://github.com/user-attachments/assets/<id> address (it redirects to a
     fresh signed copy, so a tap opens the image full size long after the page's
     own <img> address has expired);
  4. drops any image block GitHub appended at the end of the body;
  5. posts the body again, and reads it back to check.

gh sometimes rewrites the placeholders in place and sometimes leaves them and
appends the uploads after the body, in attach order; both are handled. It stops
with a message if something is wrong. What state that leaves depends on when:

  - Before the upload (an image path does not exist, a placeholder has no image,
    a placeholder has no text after it): nothing is uploaded or posted.
  - After it (gh fails, an upload cannot be matched to its placeholder, a `./name`
    reference would be left in the body): step 1 has already put the body file on
    the PR as it stands, with its `./name.png` placeholders and maybe an appended
    block, so the PR shows broken images until this is run again. The message
    says so. Fix the cause and run it again; the images upload once more, which
    is harmless. (Restoring the PR's previous body instead would not help: in
    the usual flow it is the same body with the same placeholders.)

The rewrite step is `rewrite()`, a pure function tested by test_pr_images.py.
"""

import argparse
import json
import pathlib
import re
import subprocess
import sys
import tempfile

# `![alt](./name.png)` or, in an HTML table, `href="./name.png"` / `src="./name.png"`.
PLACEHOLDER = re.compile(
    r"!\[(?P<alt>[^\]]*)\]\(\./(?P<md>[^)\s]+)\)"
    r"|(?P<attr>href|src)=(?P<q>[\"'])\./(?P<html>[^\"']+)(?P=q)")
UPLOAD_URL = re.compile(r"https://github\.com/user-attachments/assets/[0-9A-Za-z-]+")
# What may follow the body once gh has appended its uploads: images, and nothing else.
APPENDED_ITEM = re.compile(
    r"!\[[^\]]*\]\([^)]*\)|<img\b[^>]*>|<a\b[^>]*>|</a>|https://github\.com/user-attachments/\S+")
LEFTOVER = re.compile(r"\./[\w.-]+\.(?:png|jpe?g|gif|webp|mov|mp4)\b", re.IGNORECASE)


class ImagesError(Exception):
    """Something is wrong; the message says what. Whether the PR was touched depends
    on when it was raised (see the module docstring)."""


def norm(text):
    """GitHub may hand a body back with CRLF line ends."""
    return text.replace("\r\n", "\n")


def linked(alt, url):
    return f"[![{alt}]({url})]({url})"


class Token:
    """One placeholder in the local body, and the two shapes it may take on GitHub."""

    def __init__(self, m):
        self.start, self.end = m.start(), m.end()
        if m.group("md") is not None:
            self.name, self.alt = m.group("md"), m.group("alt")
            self.prefix, self.suffix = f"![{self.alt}](", ")"
        else:
            self.name, self.alt = m.group("html"), None
            self.prefix, self.suffix = f"{m.group('attr')}={m.group('q')}", m.group("q")
        self.text = m.group(0)
        # Kept as it is, or with its ./name swapped for an upload's URL.
        self.shapes = re.compile(
            re.escape(self.text) + "|" + re.escape(self.prefix) + UPLOAD_URL.pattern
            + re.escape(self.suffix))

    def replacement(self, url):
        if self.alt is not None:
            return linked(self.alt, url)
        return f"{self.prefix}{url}{self.suffix}"


def tokens(body):
    """The Token for each placeholder in `body`, in order."""
    return [Token(m) for m in PLACEHOLDER.finditer(body)]


# zip(..., strict=True) needs Python 3.10; macOS ships 3.9, so the zips below
# carry `noqa: B905`. Their lengths are equal by construction.
def align(local, remote, found):
    """What GitHub put where each placeholder was, and what it put after the body.

    The remote body is the local one with each placeholder either kept or
    replaced (in place), plus possibly an appended block. So it reads
    seg0 X0 seg1 X1 ... segN tail, where seg_i are the local text between
    placeholders. Returns ([X_i], tail), or raises ImagesError if the remote body
    does not have that shape (something else edited it)."""
    segments, pos = [], 0
    for token in found:
        segments.append(local[pos:token.start])
        pos = token.end
    segments.append(local[pos:].rstrip())
    if not segments[-1] or not all(segments[1:-1]):
        raise ImagesError("the body needs some text after the last placeholder (the attribution "
                          "line) and between any two, so each upload can be located")
    if not remote.startswith(segments[0]):
        raise ImagesError("the body on GitHub does not start with the local body's text; "
                          "was it edited since the body file was written?")
    spans, at = [], len(segments[0])
    for token, seg in zip(found, segments[1:]):  # noqa: B905
        # Match the placeholder's two known shapes first: an alt text can hold the
        # same characters as the text after it, which would end the span too soon.
        shape = token.shapes.match(remote, at)
        nxt = at + len(shape.group(0)) if shape else remote.find(seg, at)
        if nxt < 0 or not remote.startswith(seg, nxt):
            raise ImagesError("a stretch of the local body is missing from the body on "
                              f"GitHub: {seg.strip()[:60]!r}")
        spans.append(remote[at:nxt])
        at = nxt + len(seg)
    return spans, remote[at:]


def check_placeholders(found, images):
    """The image file names, in attach order, once each placeholder has an image and
    each image a placeholder."""
    names = [pathlib.PurePosixPath(i).name for i in images]
    used = {t.name for t in found}
    for name in sorted(used - set(names)):
        raise ImagesError(f"the body refers to ./{name}, which is not among the images given")
    for name in names:
        if name not in used:
            raise ImagesError(f"no ./{name} placeholder in the body for that image")
    return names


def rewrite(local, remote, images):
    """The final PR body.

    `local` is the body file's text (with ./name placeholders), `remote` the body
    read back after `gh pr edit --attach`, `images` the image file names in attach
    order. Returns the local body with every placeholder replaced by its upload's
    URL as a linked image, and no appended block."""
    local, remote = norm(local), norm(remote)
    found = tokens(local)
    names = check_placeholders(found, images)

    spans, tail = align(local, remote, found)

    urls = {}
    for token, span in zip(found, spans):  # noqa: B905
        in_place = UPLOAD_URL.search(span)
        if in_place and token.name not in urls:
            urls[token.name] = in_place.group(0)

    # What is left: uploads GitHub appended, in attach order, for the names it
    # did not rewrite in place.
    appended = UPLOAD_URL.findall(tail)
    outstanding = [n for n in names if n not in urls]
    leftover_text = APPENDED_ITEM.sub("", tail).strip()
    if leftover_text:
        raise ImagesError(f"GitHub appended something that is not an image: {leftover_text[:80]!r}")
    if len(appended) != len(outstanding):
        raise ImagesError(
            f"{len(outstanding)} image(s) had no in-place upload ({', '.join(outstanding) or 'none'}) "
            f"but {len(appended)} appended upload URL(s) were found; nothing to match them to")
    urls.update(zip(outstanding, appended))  # noqa: B905

    out, pos = [], 0
    for token in found:
        out.append(local[pos:token.start])
        out.append(token.replacement(urls[token.name]))
        pos = token.end
    out.append(local[pos:].rstrip() + "\n")
    body = "".join(out)

    left = LEFTOVER.findall(body)
    if left:
        raise ImagesError(f"relative image reference(s) left in the body: {', '.join(left)}")
    return body


def gh(*args):
    try:
        proc = subprocess.run(["gh", *args], capture_output=True, text=True)
    except OSError as err:
        raise ImagesError(f"cannot run gh: {err.strerror or err}") from err
    if proc.returncode:
        raise ImagesError(f"gh {' '.join(args[:2])} failed: "
                          f"{(proc.stderr or proc.stdout).strip() or 'no output'}")
    return proc.stdout


def read_body(number):
    try:
        return json.loads(gh("pr", "view", str(number), "--json", "body"))["body"] or ""
    except (ValueError, KeyError) as err:
        raise ImagesError(f"gh pr view did not print a body: {err}") from err


def attach_args(images, local):
    """`--attach path#alt` pairs; the alt text is the one the body's placeholder has."""
    alts = {t.name: t.alt for t in tokens(local) if t.alt}
    args = []
    for image in images:
        path = pathlib.Path(image)
        alt = alts.get(path.name)
        args += ["--attach", f"{path.resolve()}#{alt}" if alt else str(path.resolve())]
    return args


def upload_and_rewrite(number, body_path, local, images):
    """Upload, read the body back, post the rewritten body; returns it. Every
    ImagesError raised from here leaves the PR's body as gh left it."""
    # Paths in a --body-file are relative to its directory, so the uploads are
    # found by absolute path (attach_args) whatever the images' own folder is.
    gh("pr", "edit", str(number), "--body-file", str(body_path.resolve()), *attach_args(images, local))
    remote = read_body(number)
    final = rewrite(local, remote, images)
    with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as tmp:
        tmp.write(final)
    try:
        gh("pr", "edit", str(number), "--body-file", tmp.name)
    finally:
        pathlib.Path(tmp.name).unlink(missing_ok=True)
    if LEFTOVER.search(norm(read_body(number))):
        raise ImagesError("the posted body still holds a ./name reference")
    return final


def run(number, body_file, images):
    body_path = pathlib.Path(body_file)
    if not body_path.is_file():
        raise ImagesError(f"body file {body_file} does not exist")
    missing = [i for i in images if not pathlib.Path(i).is_file()]
    if missing:
        raise ImagesError(f"image path(s) do not exist: {', '.join(missing)}")
    if not images:
        raise ImagesError("no images given")
    local = body_path.read_text(encoding="utf-8")
    # A bad placeholder or a body that cannot be located fails before anything uploads.
    check_placeholders(tokens(norm(local)), images)
    align(norm(local), norm(local), tokens(norm(local)))

    # From here gh has touched the PR: its body is the body file as it stands, with
    # the ./name placeholders (gh rewrites some of them, or appends the uploads).
    try:
        final = upload_and_rewrite(number, body_path, local, images)
    except ImagesError as err:
        raise ImagesError(
            f"{err}. The PR's body is as gh left it after the upload (./name.png "
            "placeholders, maybe an appended block): fix the cause and run this again") from err

    posted = norm(read_body(number))
    count = len(UPLOAD_URL.findall(posted))
    print(f"pr_images: PR #{number} body updated; {len(images)} image(s) linked, "
          f"{count} upload URL reference(s) in the body")
    return final


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Upload screenshots to a PR and link each placeholder to its upload.")
    parser.add_argument("number", type=int, help="the pull request number")
    parser.add_argument("body_file", help="the PR body, with ![alt](./name.png) placeholders")
    parser.add_argument("images", nargs="+", help="the image files to upload")
    args = parser.parse_args(argv)
    try:
        run(args.number, args.body_file, args.images)
    except ImagesError as err:
        print(f"pr_images: {err}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
