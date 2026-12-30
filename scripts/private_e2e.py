#!/usr/bin/env python3
"""Run browser specs, or any command, against this checkout's own code.

    python3 scripts/private_e2e.py --spec make_war.spec.ts [--spec ...] [--grep TEXT]
    python3 scripts/private_e2e.py --all
    python3 scripts/private_e2e.py --hold
    python3 scripts/private_e2e.py -- sh -c 'curl -fsS "$E2E_BASE_URL/healthz"'

(`make private-e2e SPEC="a.spec.ts b.spec.ts" GREP=...`, SPEC=all, or HOLD=1.)

Each --spec has to name a spec file, or nothing is run: Playwright itself skips a
misspelled name and passes on the others. `x.spec.ts:42` runs the test on that line.

In order: takes this checkout's lock (two runs would overwrite each other's
build), runs `make build`, creates a private database, starts the server on a free
port, waits until that very process answers on it, runs the command with
E2E_BASE_URL set, then stops the server and drops the database, whatever happened.
`--db NAME` uses a database that already exists, and keeps it. `--hold` runs no command: it prints the address
and serves until it is interrupted (run it in the background, and stop it with
TaskStop). A `kill -9` of this script cleans nothing up: it leaves the server, the
command it was running, and a database named uneasy_e2e_<numbers>.

--all runs every spec, then runs the failures again on their own, one at a time. A
test that passes the second time does not fail the run, since under load a slow page
looks like a broken one, but the last line says how many there were: name them in your
report. When the first run fails with no failed test (a broken setup), there is no
second run.

Exit status: 0 the command passed; 1 it failed; 125 there is no answer (the build, the
database or the server failed, or a signal ended the command). `make` turns every failure into 2, so call the
script itself where the difference matters: in a bite check, bite.py reads 125 as
"cannot be judged", not as a test that caught the fault.
"""

import argparse
import contextlib
import fcntl
import hashlib
import json
import os
import pathlib
import random
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

from bite import ended_by_signal

PASSED, FAILED, NOT_RUN = 0, 1, 125
DB_CONTAINER = "uneasy-db-1"
DB_NAME = re.compile(r"uneasy_[a-z0-9_]+")
SHARED_DBS = ("uneasy_test",)
PORTS = range(8100, 8200)
START_SECONDS = 60
STOP_SECONDS = 10
REPO = pathlib.Path(__file__).resolve().parent.parent


class NotRun(Exception):
    """The command never started or never finished; the message says why."""


def say(text):
    print(f"private-e2e: {text}", flush=True)


def check_db_name(name):
    """Refuses the shared databases, and anything that isn't plainly a private one."""
    if not DB_NAME.fullmatch(name) or name in SHARED_DBS:
        raise NotRun(f"{name!r} is not a private database's name (uneasy_<something>, and "
                     "never uneasy_test, which other sessions use)")
    return name


def free_port(ports=PORTS):
    """A port nothing listens on. Random, so two sessions rarely try the same one."""
    for port in random.sample(ports, len(ports)):
        with socket.socket() as probe:
            try:
                probe.bind(("", port))
            except OSError:
                continue
            return port
    raise NotRun(f"no free port from {ports[0]} to {ports[-1]}")


def psql(sql):
    out = subprocess.run(["docker", "exec", DB_CONTAINER, "psql", "-U", "uneasy", "-d",
                          "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql],
                         capture_output=True, text=True)
    if out.returncode:
        raise NotRun(f"database: {out.stderr.strip()}")


@contextlib.contextmanager
def checkout_lock(repo):
    """One run at a time in a checkout: both would build into the same files."""
    digest = hashlib.sha256(str(repo).encode()).hexdigest()[:16]
    with open(pathlib.Path(tempfile.gettempdir()) / f"private-e2e-{digest}.lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise NotRun("another private-e2e run is using this checkout; wait for it, or "
                         "stop it if it is yours") from None
        yield


@contextlib.contextmanager
def database(name):
    """The named database, kept; or a new one, dropped at the end."""
    if name:
        yield check_db_name(name)
        return
    name = f"uneasy_e2e_{os.getpid()}_{random.randrange(10**6):06d}"
    psql(f"CREATE DATABASE {name}")
    try:
        yield name
    finally:
        try:
            psql(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")
        except NotRun as err:
            say(f"could not drop {name}: {err}")


def run_child(command, **kwargs):
    """subprocess.call, in a process group of its own, so that an interrupt stops what the
    command started as well (`make build` starts npm, which starts vite)."""
    child = subprocess.Popen(command, start_new_session=True, **kwargs)
    try:
        return child.wait()
    except BaseException:
        for signum in (signal.SIGTERM, signal.SIGKILL):
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(child.pid, signum)
            with contextlib.suppress(subprocess.TimeoutExpired):
                child.wait(timeout=STOP_SECONDS)
                break
        raise


def listening(pid, port):
    """Whether process `pid` itself is what listens on `port`. Asking the port alone isn't
    enough: ours spends about a second on migrations before it finds the port taken, and
    another session's server answers there all the while."""
    try:
        found = subprocess.run(["lsof", "-nP", "-a", "-p", str(pid), f"-iTCP:{port}",
                                "-sTCP:LISTEN", "-t"], capture_output=True, text=True)
    except OSError as err:
        raise NotRun(f"lsof is needed to tell whose server is on a port: {err.strerror}") from err
    return found.stdout.split() == [str(pid)]


def answers(url):
    try:
        with urllib.request.urlopen(url, timeout=2) as reply:
            return reply.status == 200
    except (OSError, urllib.error.URLError):
        return False


def stop(child):
    """Stop our own server: it is our child, so the id can't be another session's."""
    if child.poll() is None:
        child.terminate()
        try:
            child.wait(timeout=STOP_SECONDS)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


@contextlib.contextmanager
def serve(binary, port, db, log):
    """Our server on `port`, once it is our own process that listens there."""
    env = {**os.environ, "UNEASY_DEV": "1", "PORT": str(port),
           "DATABASE_URL": f"postgres://uneasy:uneasy@localhost:5432/{db}?sslmode=disable"}
    with open(log, "wb") as out:
        child = subprocess.Popen([str(binary)], cwd=REPO, env=env, stdout=out,
                                 stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + START_SECONDS
            while not (listening(child.pid, port) and answers(f"http://localhost:{port}/healthz")):
                if child.poll() is not None or time.monotonic() > deadline:
                    raise NotRun(f"the server did not start; the end of its log:\n{tail(log)}")
                time.sleep(0.2)
            yield child
        finally:
            stop(child)


def tail(path, lines=15):
    return "\n".join(pathlib.Path(path).read_text(errors="replace").splitlines()[-lines:])


def spec_path(name):
    """What to give Playwright for `name`: the end of a spec's path, with or without
    `.spec.ts`, from the repo's root or from frontend/, and maybe a `:line`. Playwright
    also takes a regular expression, or any case; those are refused here."""
    wanted, line = re.fullmatch(r"(.*?)((?::\d+){0,2})", name.removeprefix("frontend/")).groups()
    folder = REPO / "frontend"
    for spec in (folder / "tests" / "e2e").rglob("*.spec.ts"):
        path = str(spec.relative_to(folder))
        if f"/{path}".endswith((f"/{wanted}", f"/{wanted}.spec.ts")):
            return path + line
    raise NotRun(f"no spec is called {name!r} in frontend/tests/e2e")


def playwright(specs, grep, *extra):
    command = ["npx", "playwright", "test", *specs, *extra]
    if grep:
        command += ["--grep", grep]
    # Keeps the Mac from idle-sleeping mid-run, which times tests out.
    return ["caffeinate", "-i", *command] if shutil.which("caffeinate") else command


def run(command, cwd, base):
    say(f"running in {cwd.name}/: {' '.join(command)}")
    try:
        code = run_child(command, cwd=cwd, env={**os.environ, "E2E_BASE_URL": base})
    except OSError as err:
        raise NotRun(f"{command[0]}: {err.strerror}") from err
    if ended_by_signal(code):
        raise NotRun(f"a signal ended {command[0]} (exit {code}), so it says nothing")
    return code


def last_run():
    """Where Playwright records which tests failed."""
    return REPO / "frontend" / "test-results" / ".last-run.json"


def failed_tests():
    try:
        return len(json.loads(last_run().read_text())["failedTests"])
    except (OSError, ValueError, KeyError):
        return 0


def run_all(base):
    """Every spec, then the failures again alone. Returns (passed in the end, how many
    only passed the second time)."""
    frontend = REPO / "frontend"
    last_run().unlink(missing_ok=True)  # an earlier run's failures aren't this one's
    if run(playwright([], ""), frontend, base) == 0:
        return True, 0
    failed = failed_tests()
    if not failed:
        return False, 0
    say(f"{failed} failed or never got to run; running those again, one at a time")
    passed = run(playwright([], "", "--last-failed", "--workers=1"), frontend, base) == 0
    return passed, failed if passed else 0


def on_signal(signum, _frame):
    raise KeyboardInterrupt(f"signal {signum}")


def parse(argv):
    parser = argparse.ArgumentParser(description="Run specs against this checkout's own code.")
    what = parser.add_mutually_exclusive_group()
    what.add_argument("--spec", action="append", default=[], help="a spec file (repeatable)")
    what.add_argument("--all", action="store_true", help="every spec, failures again alone")
    what.add_argument("--hold", action="store_true", help="serve until interrupted")
    parser.add_argument("--grep", default="", help="only tests whose title matches")
    parser.add_argument("--db", default="", help="use this private database, and keep it")
    parser.add_argument("command", nargs="*", help="after --: a command to run instead")
    args = parser.parse_args(argv)
    chosen = bool(args.spec) + args.all + args.hold + bool(args.command)
    if chosen != 1:
        parser.error("give one of --spec, --all, --hold or a command after --")
    if args.grep and not args.spec:
        parser.error("--grep goes with --spec")
    return args


def main(argv=None):
    args = parse(argv)
    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGHUP, on_signal)
    log = pathlib.Path(tempfile.mkdtemp(prefix="private-e2e-")) / "server.log"
    second_time = 0
    try:
        specs = [spec_path(name) for name in args.spec]
        with checkout_lock(REPO), database(args.db) as db:
            say("building")
            if run_child(["make", "build"], cwd=REPO, stdout=subprocess.DEVNULL):
                raise NotRun("make build failed")
            port = free_port()
            base = f"http://localhost:{port}"
            with serve(REPO / "server", port, db, log) as child:
                say(f"serving {REPO} at {base}, database {db}, log {log}")
                if args.hold:
                    child.wait()
                    raise NotRun(f"the server stopped by itself:\n{tail(log)}")
                if args.command:
                    passed = run(args.command, REPO, base) == 0
                elif args.all:
                    passed, second_time = run_all(base)
                else:
                    passed = run(playwright(specs, args.grep), REPO / "frontend", base) == 0
                if child.poll() is not None:
                    raise NotRun(f"the server died during the run:\n{tail(log)}")
    except NotRun as err:
        say(f"NOT RUN: {err}")
        return NOT_RUN
    except KeyboardInterrupt:
        say("interrupted; the server is stopped")
        return PASSED if args.hold else NOT_RUN
    if second_time:
        say(f"passed, but {second_time} FAILED or never ran in the full run, and passed only "
            "alone (listed above)")
    else:
        say("passed" if passed else "FAILED")
    return PASSED if passed else FAILED


if __name__ == "__main__":
    sys.exit(main())
