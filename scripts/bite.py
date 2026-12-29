#!/usr/bin/env python3
"""Bite check: break a file on purpose, run a test, and put the file back.

    make bite FILE=game/foo.go FROM='x > 0' TO='x >= 0' TEST='go test ./game -run TestFoo'
    python3 scripts/bite.py FILE FROM TO TEST

"Prove each new test bites" (work-session section 4): undo the fix, watch the
test fail, restore. Doing that by hand went wrong twice with `sed -i`, which on
macOS (BSD sed) silently changes nothing, so the test "passed" on unbroken code
and the check proved nothing. This does the replacement as a plain string swap,
refuses unless FROM occurs exactly once, and always restores FILE.

TEST runs twice: first on the unbroken file, which must pass (a command that
is not found, a syntax error, a compile error or an already-failing test would
otherwise look like a test that bites), then on the broken file, which should
fail.

Exit status:
  0  TEST passed on the unbroken file and failed on the broken one: it bites;
  1  TEST passed on both: the test does not bite;
  2  the broken run never happened: bad arguments, FILE unreadable, FROM not
     found exactly once, or TEST failed on the unbroken file; or the broken
     run could not be judged: TEST was ended by a signal or exited 125 (it could
     not run its check: private_e2e.py's build failed, say), or its processes
     could not be stopped (they may still be running).
The file is restored on every path, including an interrupt (SIGINT, SIGTERM,
SIGHUP), a TEST that cannot start and one that cannot be stopped. TEST runs in a shell, from the current
directory, with its output left on the terminal.
"""

import os
import pathlib
import signal
import subprocess
import sys

BITES, DOES_NOT_BITE, REFUSED = 0, 1, 2
# What TEST exits with to say it never ran its check (git bisect's "skip" code).
NOT_RUN = 125


class Refused(Exception):
    """Nothing was run; the message says why."""


def break_file(original, old, new):
    """`original` (bytes) with `old` swapped for `new`, a literal swap. Refuses
    unless `old` occurs exactly once: zero means the code moved on and the check
    would prove nothing; two or more means the swap is not the one meant."""
    if not old:
        raise Refused("FROM is empty")
    count = original.count(old)
    if count != 1:
        raise Refused(f"FROM occurs {count} times, not exactly once")
    return original.replace(old, new)


def ended_by_signal(code):
    """Whether TEST's exit status says a signal ended it, rather than a failed check:
    negative when the shell itself was killed, 128 + the signal number (up to 159)
    when the shell reports a command that was (a `kill -9`, the OOM killer, a crash).
    A test that was killed has not shown that it fails on the broken file."""
    return code < 0 or 129 <= code <= 159


def _raise_on_signal(signum, _frame):
    raise KeyboardInterrupt(f"signal {signum}")


def start(command):
    """Start `command` in a shell, in its own process group so an interrupt can stop
    the shell and whatever it started (a `go test` and its children), not just the
    shell."""
    return subprocess.Popen(command, shell=True, start_new_session=True)


class CouldNotStop(Exception):
    """TEST's process group may still be running: the signal was refused and a
    member is alive. Not the same as a finished group, so it is never ignored."""


def _group_running(pgid):
    """Whether any process in group `pgid` is alive. A finished process that has not
    been reaped (a zombie, state Z) does not count. If `ps` cannot say, assume
    something is running: a group is only called stopped when that is shown."""
    try:
        listing = subprocess.run(["ps", "-axo", "pgid=,stat="], capture_output=True,
                                 text=True, timeout=30)
    except (OSError, subprocess.SubprocessError):
        return True
    if listing.returncode != 0:
        return True
    rows = 0
    for line in listing.stdout.splitlines():
        fields = line.split()
        if len(fields) != 2:
            continue
        rows += 1
        if fields[0] == str(pgid) and not fields[1].startswith("Z"):
            return True
    # A listing with no rows at all is not a listing: ps cannot even see itself.
    return rows == 0


def _signal_group(pgid, sig):
    """Send `sig` to group `pgid`. Nothing to signal is fine. On macOS killpg raises
    PermissionError, not ProcessLookupError, for a group whose members have all
    finished but not been reaped (seen when TEST started the app's server in the
    background and killed it in an EXIT trap without waiting for it); that is
    fine too. The same error for a group with a live member means it could not be
    stopped, and raises CouldNotStop."""
    try:
        os.killpg(pgid, sig)
    except ProcessLookupError:
        pass
    except PermissionError as err:
        if _group_running(pgid):
            raise CouldNotStop(f"not permitted to signal process group {pgid}, and a process "
                               "in it is still running") from err


def stop(child):
    """Stop the child's process group, if anything in it is still running: ask, give
    it a few seconds, then insist. Raises CouldNotStop if the group is running and
    cannot be signalled."""
    _signal_group(child.pid, signal.SIGTERM)
    try:
        child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        _signal_group(child.pid, signal.SIGKILL)
        child.wait()


def restore(path, original):
    """Write `original` back. Interrupts are held off while it is written, so a
    second Ctrl-C cannot leave the file half restored."""
    held = {signal.SIGINT, signal.SIGTERM, signal.SIGHUP}
    previous = signal.pthread_sigmask(signal.SIG_BLOCK, held)
    try:
        path.write_bytes(original)
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, previous)


def bite(path, old, new, command):
    """Break `path`, run `command`, restore `path`. Returns the exit status above."""
    path = pathlib.Path(path)
    try:
        original = path.read_bytes()
    except OSError as err:
        raise Refused(f"cannot read {path}: {err.strerror or err}") from err
    broken = break_file(original, old.encode(), new.encode())

    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, _raise_on_signal)

    print(f"bite: baseline: running on the unbroken file: {command}", flush=True)
    child = start(command)
    try:
        baseline = child.wait()
    finally:
        stop(child)
    if baseline != 0:
        raise Refused(f"TEST failed (exit {baseline}) on the unbroken file, so a failure "
                      "on the broken one would prove nothing")

    child = None
    try:
        path.write_bytes(broken)
        print(f"bite: {path} broken ({old!r} -> {new!r}); running: {command}", flush=True)
        child = start(command)
        code = child.wait()
    finally:
        # The file first: stopping the test can take seconds, and a second Ctrl-C
        # in that time must find the file already back.
        restore(path, original)
        print(f"bite: {path} restored", flush=True)
        if child is not None:
            stop(child)

    if ended_by_signal(code):
        print(f"bite: TEST was ended by a signal (exit {code}) with the file broken, not by "
              "failing: the result cannot be judged", file=sys.stderr, flush=True)
        return REFUSED
    if code == NOT_RUN:
        print("bite: TEST could not run its check with the file broken (exit 125): the result "
              "cannot be judged", file=sys.stderr, flush=True)
        return REFUSED
    if code == 0:
        print("bite: the test PASSED with the file broken: it does not bite", flush=True)
        return DOES_NOT_BITE
    print(f"bite: the test FAILED (exit {code}) with the file broken, and passed without: "
          "it bites", flush=True)
    return BITES


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 4:
        print("usage: bite.py FILE FROM TO TEST", file=sys.stderr)
        return REFUSED
    try:
        return bite(*args)
    except Refused as err:
        print(f"bite: refused: {err}", file=sys.stderr)
        return REFUSED
    except CouldNotStop as err:
        print(f"bite: could not stop the test: {err}", file=sys.stderr)
        return REFUSED
    except KeyboardInterrupt:
        print("bite: interrupted", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
