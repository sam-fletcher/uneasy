#!/usr/bin/env python3
"""Tests for pr_shots.py: finding the images, naming the files, spotting duplicates.

Run with `make test-tooling` (part of `make check-fast`). No GitHub and no
network: the run cases replace the `gh` and `curl` calls.
"""

import contextlib
import io
import os
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pr_shots as ps  # noqa: E402

BASE = "https://github.com/user-attachments/assets/"
A, B, C = BASE + "aaaa-1111", BASE + "bbbb-2222", BASE + "cccc-3333"
PNG = b"\x89PNG\r\n\x1a\n" + b"rest"
JPG = b"\xff\xd8\xff\xe0" + b"rest"


class FindImages(unittest.TestCase):
    def test_markdown_linked_html_and_bare_urls_come_in_order_once_each(self):
        body = (
            f"intro ![Picker, before]({A})\n"
            f"[![Picker, after]({B})]({B})\n"
            f'<a href="{C}"><img alt="Table view" src="{C}"></a>\n'
            f"again {A}\n"
        )
        self.assertEqual(ps.find_images(body), [
            (A, "Picker, before"), (B, "Picker, after"), (C, "Table view")])

    def test_an_html_img_with_src_before_alt_and_single_quotes(self):
        body = f"<img src='{A}' width=3 alt='Single quoted'>"
        self.assertEqual(ps.find_images(body), [(A, "Single quoted")])

    def test_a_bare_url_has_no_alt_text(self):
        self.assertEqual(ps.find_images(f"see {A}."), [(A, "")])

    def test_other_hosts_and_non_asset_paths_are_ignored(self):
        body = ("![x](https://example.com/a.png) "
                "https://github.com/user-attachments/files/123/report.pdf")
        self.assertEqual(ps.find_images(body), [])

    def test_the_first_alt_wins_when_a_url_repeats(self):
        body = f"![One]({A}) ![Two]({A})"
        self.assertEqual(ps.find_images(body), [(A, "One")])


class Naming(unittest.TestCase):
    def test_slug_lowers_and_joins_words(self):
        self.assertEqual(ps.slug("Picker, before (375px)"), "picker-before-375px")

    def test_slug_of_nothing_is_image(self):
        self.assertEqual(ps.slug(""), "image")
        self.assertEqual(ps.slug("   !!! "), "image")

    def test_slug_is_capped_and_never_ends_in_a_dash(self):
        s = ps.slug("word " * 40)
        self.assertLessEqual(len(s), ps.SLUG_MAX)
        self.assertFalse(s.endswith("-"))

    def test_file_name_counts_from_one_with_two_digits(self):
        self.assertEqual(ps.file_name(0, "Picker, before", "png"), "01-picker-before.png")
        self.assertEqual(ps.file_name(11, "", "jpg"), "12-image.jpg")


class Extension(unittest.TestCase):
    def test_the_bytes_decide_over_a_generic_content_type(self):
        self.assertEqual(ps.extension("application/octet-stream", PNG), "png")
        self.assertEqual(ps.extension("image/png", JPG), "jpg")
        self.assertEqual(ps.extension("", b"GIF89a.."), "gif")
        self.assertEqual(ps.extension("", b"RIFF\0\0\0\0WEBPVP8 "), "webp")

    def test_a_content_type_names_a_file_the_bytes_do_not(self):
        self.assertEqual(ps.extension("image/svg+xml; charset=utf-8", b"\x00\x01"), "svg")

    def test_html_is_refused_whatever_the_status(self):
        with self.assertRaisesRegex(ps.ShotsError, "HTML"):
            ps.extension("text/html; charset=utf-8", b"anything")
        with self.assertRaisesRegex(ps.ShotsError, "HTML"):
            ps.extension("image/png", b"\n <!DOCTYPE html><html>")

    def test_an_unrecognised_download_is_refused(self):
        with self.assertRaisesRegex(ps.ShotsError, "not an image"):
            ps.extension("application/zip", b"PK\x03\x04")


class Duplicates(unittest.TestCase):
    def test_each_repeat_points_at_the_first_copy(self):
        self.assertEqual(ps.same_as(["a", "b", "a", "c", "a", "b"]),
                         [None, None, 0, None, 0, 1])

    def test_nothing_repeated(self):
        self.assertEqual(ps.same_as(["a", "b"]), [None, None])

    def test_the_line_marks_a_twin(self):
        self.assertIn("= same bytes as 01-a.png", ps.describe("/d/03-b.png", "B", 9, "01-a.png"))
        self.assertNotIn("same bytes", ps.describe("/d/01-a.png", "A", 9, None))
        self.assertIn("(no alt text)", ps.describe("/d/01-a.png", "", 9, None))


class TargetDir(unittest.TestCase):
    def test_default_is_a_fresh_empty_temporary_directory(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"TMPDIR": tmp}):
            tempfile.tempdir = None
            try:
                path = ps.target_dir(None)
                self.assertTrue(path.is_dir())
                self.assertEqual(path.parent.resolve(), pathlib.Path(tmp).resolve())
                self.assertEqual(list(path.iterdir()), [])
            finally:
                tempfile.tempdir = None

    def test_a_non_empty_directory_is_refused_and_left_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            keep = pathlib.Path(tmp) / "keep.txt"
            keep.write_text("mine")
            with self.assertRaisesRegex(ps.ShotsError, "not empty"):
                ps.target_dir(tmp)
            self.assertEqual(keep.read_text(), "mine")

    def test_a_new_or_empty_directory_is_used(self):
        with tempfile.TemporaryDirectory() as tmp:
            empty = pathlib.Path(tmp)
            self.assertEqual(ps.target_dir(empty), empty)
            new = empty / "a" / "b"
            self.assertEqual(ps.target_dir(new), new)
            self.assertTrue(new.is_dir())

    def test_a_file_is_refused(self):
        with tempfile.NamedTemporaryFile() as f, self.assertRaisesRegex(ps.ShotsError, "not empty"):
            ps.target_dir(f.name)


class Run(unittest.TestCase):
    """The whole run, with gh and curl faked."""

    def run_with(self, body, served, directory):
        """Runs main; `served` maps URL to (content type, bytes). Returns (code, out, err)."""
        def fake_download(url, token, dest):
            self.assertEqual(token, "tok")
            content_type, data = served[url]
            pathlib.Path(dest).write_bytes(data)
            return content_type

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(ps, "read_body", return_value=body), \
                mock.patch.object(ps, "gh_output", return_value="tok\n"), \
                mock.patch.object(ps, "download", side_effect=fake_download), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = ps.main(["7", directory])
        return code, out.getvalue(), err.getvalue()

    def test_downloads_names_and_marks_identical_images(self):
        body = f"![Before]({A}) ![After]({B}) ![Table]({C})"
        served = {A: ("image/png", PNG), B: ("image/png", PNG), C: ("image/jpeg", JPG)}
        with tempfile.TemporaryDirectory() as tmp:
            target = os.path.join(tmp, "shots")
            code, out, err = self.run_with(body, served, target)
            self.assertEqual(code, 0, err)
            self.assertEqual(sorted(os.listdir(target)),
                             ["01-before.png", "02-after.png", "03-table.jpg"])
        lines = out.strip().splitlines()
        self.assertEqual(len(lines), 3)
        self.assertNotIn("same bytes", lines[0])
        self.assertIn("= same bytes as 01-before.png", lines[1])
        self.assertNotIn("same bytes", lines[2])
        self.assertIn(f"{len(PNG)} bytes", lines[0])
        self.assertIn("After", lines[1])

    def test_an_html_download_fails_the_run(self):
        served = {A: ("text/html", b"<!DOCTYPE html><html>sign in")}
        with tempfile.TemporaryDirectory() as tmp:
            code, out, err = self.run_with(f"![x]({A})", served, os.path.join(tmp, "d"))
        self.assertEqual(code, 1)
        self.assertIn("HTML", err)
        self.assertIn("image 1", err)

    def test_a_download_error_fails_the_run(self):
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(ps, "read_body", return_value=f"![x]({A})"), \
                mock.patch.object(ps, "gh_output", return_value="tok\n"), \
                mock.patch.object(ps, "download", side_effect=ps.ShotsError("curl failed (22)")), \
                contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(ps.main(["7", os.path.join(tmp, "d")]), 1)
        self.assertIn("curl failed (22)", err.getvalue())

    def test_a_body_with_no_images_fails_before_downloading(self):
        with tempfile.TemporaryDirectory() as tmp:
            code, _, err = self.run_with("no pictures here", {}, os.path.join(tmp, "d"))
        self.assertEqual(code, 1)
        self.assertIn("no user-attachments images", err)

    def test_a_non_empty_directory_is_refused_before_downloading(self):
        with tempfile.TemporaryDirectory() as tmp:
            (pathlib.Path(tmp) / "x").write_text("x")
            code, _, err = self.run_with(f"![x]({A})", {}, tmp)
        self.assertEqual(code, 1)
        self.assertIn("not empty", err)

    def test_the_token_is_never_in_curl_arguments(self):
        calls = []

        def fake_run(args, **kwargs):
            calls.append((args, kwargs))
            pathlib.Path(args[args.index("-o") + 1]).write_bytes(PNG)
            return mock.Mock(returncode=0, stdout="image/png", stderr="")

        with tempfile.TemporaryDirectory() as tmp, mock.patch("subprocess.run", side_effect=fake_run):
            ps.download(A, "sekrit", pathlib.Path(tmp) / "f.part")
        args, kwargs = calls[0]
        self.assertNotIn("sekrit", " ".join(args))
        self.assertIn("sekrit", kwargs["input"])


if __name__ == "__main__":
    unittest.main()
