#!/usr/bin/env python3
"""Tests for pr_images.py: the rewrite step, and the run with a fake `gh`.

Run with `make test-tooling` (part of `make check-fast`). No GitHub and no
network: `rewrite()` is a pure function of three strings, and the run cases
replace the `gh` call.
"""

import contextlib
import io
import json
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pr_images as pi  # noqa: E402

A = "https://github.com/user-attachments/assets/aaaaaaaa-1111"
B = "https://github.com/user-attachments/assets/bbbbbbbb-2222"
ATTRIBUTION = "Generated with a tool."

LOCAL = (
    "## Evidence\n\n"
    "![Picker, before](./before.png) ![Picker, after](./after.png)\n\n"
    f"{ATTRIBUTION}\n"
)


def linked(alt, url):
    return f"[![{alt}]({url})]({url})"


EXPECTED = (
    "## Evidence\n\n"
    f"{linked('Picker, before', A)} {linked('Picker, after', B)}\n\n"
    f"{ATTRIBUTION}\n"
)
IMAGES = ["/somewhere/before.png", "after.png"]


class RewriteInPlace(unittest.TestCase):
    def test_gh_rewrote_the_placeholders_in_place(self):
        remote = LOCAL.replace("./before.png", A).replace("./after.png", B)
        self.assertEqual(pi.rewrite(LOCAL, remote, IMAGES), EXPECTED)

    def test_in_place_order_need_not_be_attach_order(self):
        # Attached after-then-before; each upload still lands on its own placeholder.
        remote = LOCAL.replace("./before.png", A).replace("./after.png", B)
        self.assertEqual(pi.rewrite(LOCAL, remote, ["after.png", "before.png"]), EXPECTED)

    def test_crlf_from_github(self):
        remote = (LOCAL.replace("./before.png", A).replace("./after.png", B)).replace("\n", "\r\n")
        self.assertEqual(pi.rewrite(LOCAL, remote, IMAGES), EXPECTED)


class RewriteAppended(unittest.TestCase):
    def test_gh_left_the_placeholders_and_appended_the_uploads(self):
        remote = LOCAL + f"\n![before.png]({A})\n![after.png]({B})\n"
        self.assertEqual(pi.rewrite(LOCAL, remote, IMAGES), EXPECTED)

    def test_appended_uploads_as_img_tags(self):
        remote = LOCAL + f'\n<img src="{A}" alt="x">\n<img src="{B}" alt="y">\n'
        self.assertEqual(pi.rewrite(LOCAL, remote, IMAGES), EXPECTED)

    def test_the_appended_block_is_gone_from_the_result(self):
        remote = LOCAL + f"\n![before.png]({A})\n![after.png]({B})\n"
        self.assertNotIn("user-attachments/assets/aaaaaaaa-1111)\n!", pi.rewrite(LOCAL, remote, IMAGES))
        self.assertEqual(pi.rewrite(LOCAL, remote, IMAGES).count(A), 2)  # the link and its image

    def test_mixed_one_in_place_one_appended(self):
        remote = LOCAL.replace("./before.png", A) + f"\n![after.png]({B})\n"
        self.assertEqual(pi.rewrite(LOCAL, remote, IMAGES), EXPECTED)


class RewriteHtmlTable(unittest.TestCase):
    LOCAL = (
        "<table>\n"
        '<tr><td><a href="./one.png"><img src="./one.png" alt="One"></a></td></tr>\n'
        "</table>\n\n"
        f"{ATTRIBUTION}\n"
    )

    def test_both_attributes_of_a_table_cell_get_the_url(self):
        remote = self.LOCAL + f"\n![one.png]({A})\n"
        got = pi.rewrite(self.LOCAL, remote, ["one.png"])
        self.assertIn(f'<a href="{A}"><img src="{A}" alt="One"></a>', got)
        self.assertNotIn("./one.png", got)


class RewriteFails(unittest.TestCase):
    def test_an_upload_with_no_match_fails(self):
        remote = LOCAL + f"\n![before.png]({A})\n"  # one appended for two images
        with self.assertRaisesRegex(pi.ImagesError, "nothing to match"):
            pi.rewrite(LOCAL, remote, IMAGES)

    def test_nothing_uploaded_fails_rather_than_leaving_placeholders(self):
        with self.assertRaisesRegex(pi.ImagesError, "nothing to match"):
            pi.rewrite(LOCAL, LOCAL, IMAGES)

    def test_a_placeholder_with_no_image_fails(self):
        with self.assertRaisesRegex(pi.ImagesError, r"\./after\.png.*not among the images"):
            pi.rewrite(LOCAL, LOCAL, ["before.png"])

    def test_an_image_with_no_placeholder_fails(self):
        with self.assertRaisesRegex(pi.ImagesError, r"no \./extra\.png placeholder"):
            pi.rewrite(LOCAL, LOCAL, [*IMAGES, "extra.png"])

    def test_appended_text_that_is_not_an_image_fails(self):
        remote = LOCAL + f"\n![before.png]({A})\n![after.png]({B})\nSomeone's comment\n"
        with self.assertRaisesRegex(pi.ImagesError, "not an image"):
            pi.rewrite(LOCAL, remote, IMAGES)

    def test_a_body_edited_on_github_fails(self):
        remote = "Something else entirely\n" + LOCAL.replace("./before.png", A).replace("./after.png", B)
        with self.assertRaisesRegex(pi.ImagesError, "does not start with"):
            pi.rewrite(LOCAL, remote, IMAGES)

    def test_a_body_ending_in_a_placeholder_fails(self):
        local = "![a](./a.png)\n"
        with self.assertRaisesRegex(pi.ImagesError, "text after the last placeholder"):
            pi.rewrite(local, local, ["a.png"])

    def test_a_relative_reference_left_in_the_body_fails(self):
        # A reference the placeholder pattern does not own, such as a bare path.
        local = LOCAL.replace(ATTRIBUTION, "See ./before.png here.")
        remote = local.replace("./before.png", A, 1).replace("./after.png", B, 1)
        with self.assertRaisesRegex(pi.ImagesError, "relative image reference"):
            pi.rewrite(local, remote, IMAGES)


class Run(unittest.TestCase):
    """The whole run against a fake gh that appends, as gh sometimes does."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        d = pathlib.Path(self.dir.name)
        self.body = d / "pr-body.md"
        self.body.write_text(LOCAL, encoding="utf-8")
        for name in ("before.png", "after.png"):
            (d / name).write_bytes(b"\x89PNG")
        self.images = [str(d / "before.png"), str(d / "after.png")]
        self.posted = []
        self.calls = []

    def fake_gh(self, *args):
        self.calls.append(args)
        if args[:2] == ("pr", "edit") and "--attach" in args:
            self.remote = LOCAL + f"\n![before.png]({A})\n![after.png]({B})\n"
            return ""
        if args[:2] == ("pr", "edit"):
            self.remote = pathlib.Path(args[args.index("--body-file") + 1]).read_text()
            self.posted.append(self.remote)
            return ""
        return '{"body": %s}' % json.dumps(self.remote)

    def go(self, images=None):
        out = io.StringIO()
        with mock.patch.object(pi, "gh", self.fake_gh), contextlib.redirect_stdout(out):
            return pi.run(7, self.body, self.images if images is None else images)

    def test_uploads_once_then_posts_the_rewritten_body(self):
        self.go()
        attaches = [c for c in self.calls if "--attach" in c]
        self.assertEqual(len(attaches), 1)
        self.assertEqual(self.posted, [EXPECTED])

    def test_alt_text_follows_the_placeholder(self):
        self.go()
        attach = [a for a in self.calls[0] if "#" in a]
        self.assertEqual([a.split("#", 1)[1] for a in attach], ["Picker, before", "Picker, after"])

    def test_a_missing_image_fails_before_anything_is_sent(self):
        with self.assertRaisesRegex(pi.ImagesError, "do not exist"):
            self.go([self.images[0], "/no/such/after.png"])
        self.assertEqual(self.calls, [])

    def test_a_missing_body_file_fails_before_anything_is_sent(self):
        self.body.unlink()
        with self.assertRaisesRegex(pi.ImagesError, "body file"):
            self.go()
        self.assertEqual(self.calls, [])

    def test_a_placeholder_with_no_image_fails_before_anything_is_sent(self):
        with self.assertRaisesRegex(pi.ImagesError, "not among the images"):
            self.go(self.images[:1])
        self.assertEqual(self.calls, [])

    def test_a_failure_after_the_upload_says_the_pr_was_touched(self):
        # gh uploads nothing back: no in-place URL and no appended block.
        def gh_with_no_uploads(*args):
            self.calls.append(args)
            if args[:2] == ("pr", "edit"):
                self.posted.append("body file as it stands")
                self.remote = LOCAL
                return ""
            return '{"body": %s}' % json.dumps(self.remote)

        out = io.StringIO()
        with mock.patch.object(pi, "gh", gh_with_no_uploads), contextlib.redirect_stdout(out):
            with self.assertRaises(pi.ImagesError) as raised:
                pi.run(7, self.body, self.images)
        message = str(raised.exception)
        self.assertIn("nothing to match", message)
        self.assertIn("as gh left it", message)
        self.assertIn("run this again", message)
        self.assertEqual(len(self.posted), 1)  # the upload's edit only; no rewritten body

    def test_a_failure_before_the_upload_does_not_claim_the_pr_was_touched(self):
        with self.assertRaises(pi.ImagesError) as raised:
            self.go(self.images[:1])
        self.assertNotIn("as gh left it", str(raised.exception))
        self.assertEqual(self.calls, [])

    def test_main_reports_a_failure_on_stderr_and_exits_one(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = pi.main(["7", str(self.body), "/no/such/before.png"])
        self.assertEqual(code, 1)
        self.assertIn("pr_images: image path(s) do not exist", err.getvalue())


if __name__ == "__main__":
    unittest.main()
