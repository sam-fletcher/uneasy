#!/usr/bin/env python3
"""Tests for bite.py, run as the Makefile runs it.

Run with `make test-tooling` (part of `make check-fast`). Each case copies a
small file into a temporary folder, runs bite.py (or `make bite`) on it in a
child process, and checks the exit status and that the file's bytes are back as
they were. TEST commands here pass on the unbroken file, as bite.py requires.
"""

import io
import os
import pathlib
import signal
import subprocess
import sys
import tempfile
import textwrap
import time
import unittest
from unittest import mock

SCRIPTS = pathlib.Path(__file__).resolve().parent
SCRIPT = SCRIPTS / "bite.py"
REPO = SCRIPTS.parent
sys.path.insert(0, str(SCRIPTS))
import bite  # noqa: E402  (after the path tweak, to test stop() directly)
ORIGINAL = b"alpha\nbeta = 1\ngamma\n"


class BiteCase(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.file = pathlib.Path(self.dir.name) / "target.txt"
        self.file.write_bytes(ORIGINAL)
        self.marker = pathlib.Path(self.dir.name) / "ran"

    def start(self, old, new, command):
        return subprocess.Popen(
            [sys.executable, str(SCRIPT), str(self.file), old, new, command],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def run_bite(self, old, new, command):
        proc = self.start(old, new, command)
        out, err = proc.communicate(timeout=30)
        return proc.returncode, out, err

    def assertRestored(self):
        self.assertEqual(self.file.read_bytes(), ORIGINAL)

    def holds(self, text):
        """A TEST that passes while the file holds `text`, and fails once it does not."""
        return f"grep -qF '{text}' {self.file}"


class Replacement(BiteCase):
    def test_a_test_that_fails_only_on_the_broken_file_bites(self):
        code, out, _ = self.run_bite("beta = 1", "beta = 2", self.holds("beta = 1"))
        self.assertEqual(code, 0, msg=out)
        self.assertIn("it bites", out)
        self.assertRestored()

    def test_the_test_runs_against_the_broken_file(self):
        # Passes unbroken (the file holds beta = 1); on the broken file it must see beta = 2.
        command = f"grep -q 'beta = 1' {self.file} || grep -q 'beta = 2' {self.file}"
        code, out, _ = self.run_bite("beta = 1", "beta = 2", command)
        self.assertEqual(code, 1, msg=out)  # it passed on both, so it did not bite
        self.assertIn("does not bite", out)
        self.assertRestored()

    def test_a_test_that_passes_on_the_broken_file_does_not_bite(self):
        code, out, _ = self.run_bite("beta = 1", "beta = 2", "true")
        self.assertEqual(code, 1, msg=out)
        self.assertRestored()

    def test_the_replacement_is_literal_not_a_regex(self):
        self.file.write_bytes(b"a.c abc\n")
        # A regex swap of a.c would also hit abc: two matches, a refusal (exit 2).
        code, out, _ = self.run_bite("a.c", "X", f"grep -qF 'a.c abc' {self.file}")
        self.assertEqual(code, 0, msg=out)
        self.assertEqual(self.file.read_bytes(), b"a.c abc\n")

    def test_the_replacement_may_be_empty(self):
        code, _, _ = self.run_bite("beta = 1\n", "", self.holds("beta"))
        self.assertEqual(code, 0)  # beta is gone, so grep failed
        self.assertRestored()


class Baseline(BiteCase):
    """TEST must pass on the unbroken file, or a failure on the broken one proves nothing."""

    def assertRefusedAtBaseline(self, command):
        code, out, err = self.run_bite("beta = 1", "beta = 2", command)
        self.assertEqual(code, 2, msg=out + err)
        self.assertIn("on the unbroken file", err)
        self.assertNotIn("broken (", out)  # the file was never broken
        self.assertRestored()

    def test_a_test_that_already_fails_is_refused(self):
        self.assertRefusedAtBaseline("exit 3")

    def test_a_command_that_is_not_found_is_refused(self):
        # Exit 127. Counted as a failure it would pass for a test that bites.
        self.assertRefusedAtBaseline("no-such-command-anywhere")

    def test_a_shell_syntax_error_is_refused(self):
        self.assertRefusedAtBaseline("if then fi (")


class NeverRan(BiteCase):
    def test_a_check_that_could_not_run_is_not_a_bite(self):
        # private_e2e.py exits 125 when the build fails, which breaking a file can cause.
        code, _, err = self.run_bite("beta = 1", "beta = 2", f"{self.holds('beta = 1')} || exit 125")
        self.assertEqual(code, 2, msg=err)
        self.assertIn("cannot be judged", err)
        self.assertRestored()


class Restores(BiteCase):
    def test_a_terminated_run_restores_and_stops_the_test(self):
        # Passes at once on the unbroken file; on the broken one it starts, then hangs.
        command = (f"if grep -q 'beta = 2' {self.file}; then touch {self.marker}; sleep 30; fi")
        proc = self.start("beta = 1", "beta = 2", command)
        for _ in range(100):
            if self.marker.exists():
                break
            time.sleep(0.1)
        self.assertTrue(self.marker.exists(), "the test command never started on the broken file")
        self.assertEqual(self.file.read_bytes(), ORIGINAL.replace(b"beta = 1", b"beta = 2"))
        proc.send_signal(signal.SIGTERM)
        proc.communicate(timeout=30)
        self.assertRestored()

    def test_a_second_signal_while_stopping_still_leaves_the_file_restored(self):
        # A TEST that ignores SIGTERM keeps stop() waiting; a second SIGTERM then arrives.
        command = (f"if grep -q 'beta = 2' {self.file}; then touch {self.marker}; "
                   "trap '' TERM; sleep 3; fi")
        proc = self.start("beta = 1", "beta = 2", command)
        for _ in range(100):
            if self.marker.exists():
                break
            time.sleep(0.1)
        self.assertTrue(self.marker.exists())
        proc.send_signal(signal.SIGTERM)
        time.sleep(0.3)
        self.assertRestored()  # restored before it waits on the child
        proc.send_signal(signal.SIGTERM)
        proc.communicate(timeout=30)
        self.assertRestored()

    def assertJudgedNothing(self, command):
        proc = self.start("beta = 1", "beta = 2", command)
        _, err = proc.communicate(timeout=30)
        self.assertEqual(proc.returncode, 2, msg=err)
        self.assertIn("cannot be judged", err)
        self.assertRestored()

    def test_a_test_killed_from_outside_is_not_a_test_that_bites(self):
        # The shell itself is killed (-9), and the file is the broken one at that moment.
        self.assertJudgedNothing(f"if grep -q 'beta = 2' {self.file}; then kill -9 $$; fi")

    def test_a_command_killed_inside_the_test_is_not_a_test_that_bites(self):
        # The shell reports a command that a signal ended as 128 + the signal number.
        self.assertJudgedNothing(f"if grep -q 'beta = 2' {self.file}; then sh -c 'kill -9 $$'; fi")

    def test_the_file_mode_survives(self):
        os.chmod(self.file, 0o755)
        self.run_bite("beta = 1", "beta = 2", self.holds("beta = 1"))
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o755)


class Refuses(BiteCase):
    def assertRefused(self, old, reason):
        code, _, err = self.run_bite(old, "X", f"touch {self.marker}")
        self.assertEqual(code, 2, msg=err)
        self.assertIn(reason, err)
        self.assertFalse(self.marker.exists(), "TEST ran although the swap was refused")
        self.assertRestored()

    def test_zero_matches(self):
        self.assertRefused("not in the file", "0 times")

    def test_two_matches(self):
        self.file.write_bytes(ORIGINAL + ORIGINAL)
        code, _, err = self.run_bite("beta = 1", "X", f"touch {self.marker}")
        self.assertEqual(code, 2, msg=err)
        self.assertIn("2 times", err)
        self.assertFalse(self.marker.exists())
        self.assertEqual(self.file.read_bytes(), ORIGINAL + ORIGINAL)

    def test_empty_from(self):
        self.assertRefused("", "FROM is empty")

    def test_a_missing_file(self):
        self.file.unlink()
        code, _, err = self.run_bite("beta", "X", "true")
        self.assertEqual(code, 2)
        self.assertIn("cannot read", err)

    def test_wrong_argument_count(self):
        proc = subprocess.run([sys.executable, str(SCRIPT), "only-one"],
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 2)
        self.assertIn("usage", proc.stderr)


class Unreaped:
    """Stands in for the Popen of a test command that has already ended: stop() only
    needs its pid (the process group) and a wait() that returns."""

    def __init__(self, pid):
        self.pid = pid

    def wait(self, timeout=None):
        return 0


class StoppingAGroup(unittest.TestCase):
    """stop() signals the test command's process group after it ends. A group whose
    only members have finished but not been reaped (zombies) makes macOS's killpg
    raise PermissionError, not ProcessLookupError. It happened with a TEST that
    started the app's server in the background and killed it in an EXIT trap
    without waiting for it. A PermissionError for a group that is still running
    must not pass as stopped."""

    def setUp(self):
        self.helpers = []
        self.addCleanup(self.reap_helpers)

    def reap_helpers(self):
        for helper in self.helpers:
            helper.kill()
            helper.wait()
            helper.stdout.close()

    def helper(self, code):
        proc = subprocess.Popen([sys.executable, "-c", textwrap.dedent(code)],
                                stdout=subprocess.PIPE, text=True, start_new_session=True)
        self.helpers.append(proc)
        return proc

    def state(self, pid):
        out = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)],
                             capture_output=True, text=True).stdout.strip()
        return out

    def test_a_group_of_unreaped_zombies_counts_as_stopped(self):
        # The helper forks a child that leads a group of its own and exits at once;
        # the helper never waits for it, so the group holds one zombie, as the item
        # describes, and nothing else.
        proc = self.helper("""
            import os, time
            pid = os.fork()
            if pid == 0:
                os.setpgid(0, 0)
                os._exit(0)
            print(pid, flush=True)
            time.sleep(60)
        """)
        zombie = int(proc.stdout.readline())
        for _ in range(100):
            if self.state(zombie).startswith("Z"):
                break
            time.sleep(0.05)
        self.assertTrue(self.state(zombie).startswith("Z"), "the helper's child never became a zombie")
        bite.stop(Unreaped(zombie))  # raised PermissionError on macOS

    def test_a_group_that_is_gone_counts_as_stopped(self):
        done = subprocess.Popen(["true"], start_new_session=True)
        done.wait()
        bite.stop(done)

    def test_a_refused_signal_to_a_group_still_running_is_not_stopped(self):
        # The group is alive; killpg is made to say "not permitted", which is what
        # it says for a group we may not signal. stop() must not report it stopped.
        proc = self.helper("import time; time.sleep(60)")  # leads its own group
        with mock.patch.object(bite.os, "killpg", side_effect=PermissionError(1, "Operation not permitted")):
            with self.assertRaises(bite.CouldNotStop):
                bite.stop(Unreaped(proc.pid))

    def test_a_group_that_ps_cannot_list_is_not_called_stopped(self):
        # With ps failing there is no proof the group is gone, so a refused signal stands.
        refused = mock.patch.object(bite.os, "killpg", side_effect=PermissionError(1, "Operation not permitted"))
        for failure in (subprocess.CompletedProcess(["ps"], 1, "", "boom"), OSError("no ps")):
            ps = mock.patch.object(bite.subprocess, "run",
                                   **({"side_effect": failure} if isinstance(failure, OSError)
                                      else {"return_value": failure}))
            with self.subTest(failure=failure), refused, ps, self.assertRaises(bite.CouldNotStop):
                bite.stop(Unreaped(12345))

    def refuse_after_the_baseline(self):
        """killpg: fine for the baseline run's stop, refused for the broken run's, which
        is the one that comes after the file was changed."""
        calls = []

        def killpg(_pgid, _sig):
            calls.append(1)
            if len(calls) == 1:
                raise ProcessLookupError()
            raise PermissionError(1, "Operation not permitted")

        return mock.patch.object(bite.os, "killpg", side_effect=killpg)

    def target(self):
        target = pathlib.Path(tempfile.mkdtemp()) / "t.txt"
        self.addCleanup(target.unlink, missing_ok=True)
        target.write_bytes(ORIGINAL)
        return target

    def test_the_file_is_restored_when_the_test_cannot_be_stopped(self):
        # The broken run happens, then its group cannot be stopped. restore() runs
        # before stop(), so the file is back although bite raised.
        target = self.target()
        proc = self.helper("import time; time.sleep(60)")  # leads its own group
        broken_seen = []

        def start(_command):
            broken_seen.append(target.read_bytes())
            return Unreaped(proc.pid)

        with mock.patch.object(bite, "start", side_effect=start), self.refuse_after_the_baseline(), \
                self.assertRaises(bite.CouldNotStop):
            bite.bite(str(target), "beta = 1", "beta = 2", "true")
        self.assertEqual(broken_seen, [ORIGINAL, ORIGINAL.replace(b"beta = 1", b"beta = 2")])
        self.assertEqual(target.read_bytes(), ORIGINAL)

    def test_a_test_that_cannot_be_stopped_exits_2_and_says_so(self):
        target = self.target()
        proc = self.helper("import time; time.sleep(60)")
        with mock.patch.object(bite, "start", side_effect=lambda _c: Unreaped(proc.pid)), \
                self.refuse_after_the_baseline(), mock.patch.object(sys, "stderr", new=io.StringIO()) as err:
            code = bite.main([str(target), "beta = 1", "beta = 2", "true"])
        self.assertEqual(code, 2)
        self.assertIn("could not stop", err.getvalue())
        self.assertEqual(target.read_bytes(), ORIGINAL)

    def test_a_listing_with_no_rows_is_not_proof_of_a_stopped_group(self):
        refused = mock.patch.object(bite.os, "killpg", side_effect=PermissionError(1, "Operation not permitted"))
        empty = mock.patch.object(bite.subprocess, "run", return_value=subprocess.CompletedProcess(["ps"], 0, "", ""))
        with refused, empty, self.assertRaises(bite.CouldNotStop):
            bite.stop(Unreaped(12345))


class ThroughMake(BiteCase):
    """`make bite` hands its values over whole: make expands `$` in a command-line
    value unless the Makefile copies it with $(value ...)."""

    def run_make(self, *args):
        # Not the caller's make state: run under `make bite`, MAKEFLAGS and the
        # environment would carry that run's FILE, FROM, TO and TEST into this one.
        drop = ("MAKEFLAGS", "MAKELEVEL", "MFLAGS", "FILE", "FROM", "TO", "TEST")
        env = {k: v for k, v in os.environ.items() if k not in drop and not k.startswith("BITE_")}
        return subprocess.run(["make", "--no-print-directory", "-C", str(REPO), "bite", *args],
                              capture_output=True, text=True, timeout=60, env=env)

    def make_bite(self, old, new, command):
        proc = self.run_make(f"FILE={self.file}", f"FROM={old}", f"TO={new}", f"TEST={command}")
        return proc.returncode, proc.stdout, proc.stderr

    def test_a_dollar_in_from_and_to_reaches_the_script_as_typed(self):
        self.file.write_bytes(b'a $HOME "q" b\n')
        code, out, err = self.make_bite('$HOME "q"', "[$X]", f"grep -qxF 'a $HOME \"q\" b' {self.file}")
        self.assertEqual(code, 0, msg=out + err)
        # Expanded by make, FROM would have been 'OME "q"' and still matched once.
        self.assertIn(repr('$HOME "q"') + " -> " + repr("[$X]"), out)
        self.assertEqual(self.file.read_bytes(), b'a $HOME "q" b\n')

    def test_a_dollar_in_test_reaches_the_shell_as_typed(self):
        # `"^T$"` ends in `$"`, which make would eat, leaving an unterminated quote.
        # (make itself exits 2 for any failed recipe, so read the script's words.)
        code, out, err = self.make_bite("alpha", "ALPHA", 'echo T | grep -q "^T$"')
        self.assertIn("does not bite", out, msg=out + err)
        self.assertNotIn("refused", err)
        self.assertRestored()

    def test_missing_values_are_a_usage_error(self):
        proc = self.run_make("FILE=x")
        self.assertEqual(proc.returncode, 2)
        self.assertIn("usage: make bite", proc.stderr)


if __name__ == "__main__":
    unittest.main()
