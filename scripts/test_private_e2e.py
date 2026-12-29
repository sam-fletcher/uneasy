#!/usr/bin/env python3
"""Tests for private_e2e.py that need no database, browser or build.

Run with `make test-tooling` (part of `make check-fast`). A small Python web server
stands in for ./server, so the start, the checks and the stopping are the real ones.
"""

import contextlib
import io
import os
import pathlib
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from unittest import mock

SCRIPTS = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
import private_e2e as tool  # noqa: E402

FAKE_SERVER = """\
    #!{python}
    import http.server, os
    class Healthy(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200); self.end_headers()
        def log_message(self, *args): pass
    print("db", os.environ["DATABASE_URL"], flush=True)
    http.server.HTTPServer(("", int(os.environ["PORT"])), Healthy).serve_forever()
"""


class Case(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = pathlib.Path(folder.name)
        self.log = self.dir / "server.log"
        quiet = contextlib.redirect_stdout(io.StringIO())
        self.out = quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)

    def binary(self, text):
        path = self.dir / "server"
        path.write_text(textwrap.dedent(text).format(python=sys.executable))
        path.chmod(0o755)
        return path


@unittest.skipUnless(shutil.which("lsof"), "needs lsof")
class Serving(Case):
    def test_serves_while_inside_and_stops_after(self):
        port = tool.free_port()
        with tool.serve(self.binary(FAKE_SERVER), port, "uneasy_x", self.log) as child:
            self.assertTrue(tool.answers(f"http://localhost:{port}/healthz"))
            self.assertIn("/uneasy_x?", self.log.read_text())
        self.assertIsNotNone(child.poll())
        self.assertFalse(tool.answers(f"http://localhost:{port}/healthz"))

    def test_stops_when_the_run_raises(self):
        with self.assertRaises(ValueError), \
                tool.serve(self.binary(FAKE_SERVER), tool.free_port(), "uneasy_x", self.log) as child:
            raise ValueError
        self.assertIsNotNone(child.poll())

    def test_a_server_that_exits_is_not_run(self):
        broken = self.binary("#!/bin/sh\necho no such table\nexit 1\n")
        with self.assertRaisesRegex(tool.NotRun, "no such table"), \
                tool.serve(broken, tool.free_port(), "uneasy_x", self.log):
            self.fail("should not get here")

    def test_another_sessions_server_on_the_port_is_not_ours(self):
        port = tool.free_port()
        with tool.serve(self.binary(FAKE_SERVER), port, "uneasy_x", self.log):
            # Ours runs its migrations, then finds the port taken. The other answers all along.
            late = self.binary("#!/bin/sh\nsleep 2\necho address already in use\nexit 1\n")
            with self.assertRaisesRegex(tool.NotRun, "address already in use"), \
                    tool.serve(late, port, "uneasy_y", self.dir / "other.log"):
                self.fail("the other server was taken for ours")


class Guards(Case):
    def test_database_names(self):
        self.assertEqual(tool.check_db_name("uneasy_claude_dice"), "uneasy_claude_dice")
        for bad in ("uneasy", "uneasy_test", "postgres", "uneasy_x; DROP", "", "UNEASY_X"):
            with self.subTest(bad), self.assertRaises(tool.NotRun):
                tool.check_db_name(bad)

    def test_a_taken_port_is_passed_over(self):
        with socket.socket() as held:
            held.bind(("", 0))
            taken = held.getsockname()[1]
            with self.assertRaises(tool.NotRun):
                tool.free_port(range(taken, taken + 1))

    def test_one_run_at_a_time_in_a_checkout(self):
        with tool.checkout_lock(self.dir):
            with self.assertRaises(tool.NotRun), tool.checkout_lock(self.dir):
                self.fail("two runs held the lock")
            with tool.checkout_lock(self.dir / "another"):
                pass
        with tool.checkout_lock(self.dir):
            pass

    def test_a_new_database_is_dropped_and_a_named_one_kept(self):
        with mock.patch.object(tool, "psql") as psql:
            with self.assertRaises(ValueError), tool.database("") as name:
                raise ValueError
            self.assertEqual([c.args[0].split()[0] for c in psql.call_args_list], ["CREATE", "DROP"])
            self.assertIn(name, psql.call_args_list[1].args[0])
            psql.reset_mock()
            with tool.database("uneasy_mine") as name:
                self.assertEqual(name, "uneasy_mine")
            psql.assert_not_called()

    def test_asks_for_exactly_one_thing(self):
        for argv in ([], ["--all", "--spec", "a"], ["--hold", "--", "ls"], ["--grep", "x"],
                     ["--all", "--grep", "x"]):
            with self.subTest(argv), contextlib.redirect_stderr(io.StringIO()), \
                    self.assertRaises(SystemExit):
                tool.parse(argv)

    def test_every_spec_named_has_to_exist(self):
        folder = self.dir / "frontend" / "tests" / "e2e"
        folder.mkdir(parents=True)
        (folder / "smoke.spec.ts").touch()
        found = "tests/e2e/smoke.spec.ts"
        with mock.patch.object(tool, "REPO", self.dir):
            for name in ("smoke.spec.ts", "smoke", "e2e/smoke.spec.ts", found, f"frontend/{found}"):
                self.assertEqual(tool.spec_path(name), found)
            self.assertEqual(tool.spec_path("smoke.spec.ts:42"), f"{found}:42")
            for name in ("", ".", "/", "home_ptich.spec.ts", "moke.spec.ts", ".spec.ts", ":42"):
                with self.subTest(name), self.assertRaisesRegex(tool.NotRun, "no spec is called"):
                    tool.spec_path(name)

    def test_a_misspelled_spec_stops_the_run_before_the_build(self):
        with mock.patch.object(tool, "run_child") as child, mock.patch.object(tool, "psql") as psql, \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(tool.main(["--spec", "home_ptich.spec.ts"]), tool.NOT_RUN)
        child.assert_not_called()
        psql.assert_not_called()

    def interrupted(self, script):
        """Interrupts run_child while `script` runs; `script` writes a process id to $PID_FILE.
        Fails unless that process is gone soon after."""
        pid_file = self.dir / "pid"
        previous = signal.signal(signal.SIGTERM, tool.on_signal)
        self.addCleanup(signal.signal, signal.SIGTERM, previous)
        with self.assertRaises(KeyboardInterrupt):
            tool.run_child(["sh", "-c", script], env={
                **os.environ, "PID_FILE": str(pid_file), "PARENT": str(os.getpid())})
        pid = int(pid_file.read_text())
        for _ in range(50):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return
            time.sleep(0.1)
        os.kill(pid, signal.SIGKILL)
        self.fail("it is still running")

    def test_an_interrupt_stops_what_the_command_started(self):
        self.interrupted("sleep 60 & echo $! > $PID_FILE; kill -TERM $PARENT; wait")

    def test_a_command_that_ignores_the_first_signal_is_killed(self):
        with mock.patch.object(tool, "STOP_SECONDS", 0.5):
            self.interrupted("trap '' TERM; echo $$ > $PID_FILE; kill -TERM $PARENT; "
                             "while :; do sleep 0.1; done")


class Runs(Case):
    """main(), with the build, the database and the server stood in for."""

    def main(self, *argv, codes=(0,), build=0, alive=None, failed=2):
        self.ran = []
        codes = iter(codes)

        def fake_run(command, cwd, base):
            self.ran.append(command)
            return next(codes)

        @contextlib.contextmanager
        def fake_serve(*_args):
            yield mock.Mock(poll=lambda: alive)

        self.log.write_text("the log")
        with mock.patch.object(tool, "run", fake_run), mock.patch.object(tool, "serve", fake_serve), \
                mock.patch.object(tool, "psql"), mock.patch.object(tool, "tail", return_value=""), \
                mock.patch.object(tool, "REPO", self.dir), \
                mock.patch.object(tool, "spec_path", side_effect=str), \
                mock.patch.object(tool, "failed_tests", return_value=failed), \
                mock.patch.object(tool, "last_run", return_value=self.dir / "last-run.json"), \
                mock.patch.object(tool, "run_child", return_value=build):
            return tool.main(list(argv))

    def test_specs_pass_and_fail(self):
        self.assertEqual(self.main("--spec", "a.spec.ts", "--grep", "one"), tool.PASSED)
        self.assertEqual(self.ran[0][-3:], ["a.spec.ts", "--grep", "one"])
        self.assertEqual(self.main("--spec", "a.spec.ts", codes=(1,)), tool.FAILED)
        self.assertEqual(len(self.ran), 1, "a chosen spec's failure is not tried again")

    def test_all_runs_failures_again_alone(self):
        self.assertEqual(self.main("--all"), tool.PASSED)
        self.assertEqual(len(self.ran), 1)
        self.assertEqual(self.main("--all", codes=(1, 0)), tool.PASSED)
        self.assertEqual(self.ran[1][-2:], ["--last-failed", "--workers=1"])
        self.assertIn("passed, but 2 FAILED or never ran", self.out.getvalue().splitlines()[-1])
        self.assertEqual(self.main("--all", codes=(1, 1)), tool.FAILED)
        self.assertEqual(self.main("--all", codes=(1,), failed=0), tool.FAILED)
        self.assertEqual(len(self.ran), 1, "a broken setup has no failed tests to try again")

    def test_a_command_a_signal_ended_gives_no_answer(self):
        # A bite check would otherwise count a killed Playwright as a test that caught it.
        for script in ("exit 137", "kill -9 $$"):
            with self.subTest(script), contextlib.redirect_stdout(io.StringIO()), \
                    self.assertRaisesRegex(tool.NotRun, "a signal ended"):
                tool.run(["sh", "-c", script], self.dir, "http://localhost:1")

    def test_an_earlier_runs_failures_are_forgotten(self):
        stale = self.dir / "last-run.json"
        stale.write_text('{"failedTests": ["old"]}')
        self.main("--all")
        self.assertFalse(stale.exists())

    def test_what_never_ran_is_not_a_failure_of_the_test(self):
        self.assertEqual(self.main("--spec", "a", build=1), tool.NOT_RUN)
        self.assertEqual(self.ran, [])
        self.assertEqual(self.main("--spec", "a", codes=(1,), alive=2), tool.NOT_RUN,
                         "the server died under the run")


class Record(Case):
    def test_counts_the_failures_playwright_recorded(self):
        with mock.patch.object(tool, "REPO", self.dir):
            self.assertEqual(tool.failed_tests(), 0)
            folder = self.dir / "frontend" / "test-results"
            folder.mkdir(parents=True)
            (folder / ".last-run.json").write_text('{"status": "failed", "failedTests": ["a", "b"]}')
            self.assertEqual(tool.failed_tests(), 2)


@unittest.skipUnless(shutil.which("lsof"), "needs lsof")
class RealCommand(Case):
    def test_the_command_is_told_where_the_server_is(self):
        self.assertEqual(tool.run(["sh", "-c", 'test "$E2E_BASE_URL" = http://here'], self.dir,
                                  "http://here"), 0)
        with self.assertRaises(tool.NotRun):
            tool.run(["no-such-program"], self.dir, "")

    def test_an_interrupt_stops_the_server(self):
        script = textwrap.dedent(f"""\
            import pathlib, sys, contextlib
            sys.path.insert(0, {str(SCRIPTS)!r})
            import private_e2e as tool
            tool.REPO = pathlib.Path({str(self.dir)!r})
            tool.psql = lambda sql: print(sql.split()[0], flush=True)
            sys.exit(tool.main(["--hold"]))
            """)
        self.binary(FAKE_SERVER)
        (self.dir / "Makefile").write_text("build:\n\t@true\n")
        child = subprocess.Popen([sys.executable, "-c", script], stdout=subprocess.PIPE, text=True)
        self.addCleanup(child.stdout.close)
        for line in child.stdout:
            if "serving" in line:
                url = line.split(" at ")[1].split(",")[0] + "/healthz"
                break
        self.assertTrue(tool.answers(url))
        child.terminate()
        rest = child.stdout.read()
        child.wait(timeout=20)
        self.assertIn("DROP", rest)
        time.sleep(0.1)
        self.assertFalse(tool.answers(url))


if __name__ == "__main__":
    os.environ.pop("E2E_BASE_URL", None)
    unittest.main()
